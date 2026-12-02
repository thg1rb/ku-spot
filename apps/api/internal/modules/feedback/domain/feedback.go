package domain

import (
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

var ErrAlreadySubmitted = errors.New("feedback already submitted")

type Verdict string

const (
	Satisfied    Verdict = "SATISFIED"
	Dissatisfied Verdict = "DISSATISFIED"
)

func VerdictFromSatisfied(satisfied bool) Verdict {
	if satisfied {
		return Satisfied
	}
	return Dissatisfied
}

type Ratings struct {
	Speed         Verdict `json:"speed"`
	Quality       Verdict `json:"quality"`
	Communication Verdict `json:"communication"`
	Overall       Verdict `json:"overall"`
}

type Reasons struct {
	Speed         []string `json:"speed"`
	Quality       []string `json:"quality"`
	Communication []string `json:"communication"`
}

type Input struct {
	Ratings Ratings `json:"ratings"`
	Reasons Reasons `json:"reasons"`
	Comment *string `json:"comment"`
}

var speedReasons = []string{"SLOW_REVIEW", "SLOW_START", "SLOW_RESOLUTION", "OTHER"}
var qualityReasons = []string{"NOT_FIXED", "UNTIDY_OR_UNSAFE", "WRONG_LOCATION_OR_SCOPE", "RECURRING_ISSUE", "OTHER"}
var communicationReasons = []string{"LACK_OF_UPDATES", "UNCLEAR_SUMMARY", "INSUFFICIENT_EVIDENCE", "UNCLEAR_THREAD_COMMUNICATION", "OTHER"}

func (r Reasons) Normalized() Reasons {
	return Reasons{
		Speed:         orderReasons(r.Speed, speedReasons),
		Quality:       orderReasons(r.Quality, qualityReasons),
		Communication: orderReasons(r.Communication, communicationReasons),
	}
}

func orderReasons(selected, allowed []string) []string {
	ordered := []string{}
	for _, code := range allowed {
		if slices.Contains(selected, code) {
			ordered = append(ordered, code)
		}
	}
	// Keep invalid codes available for validation regardless of normalization order.
	for _, code := range selected {
		if !slices.Contains(allowed, code) {
			ordered = append(ordered, code)
		}
	}
	return ordered
}

func (i Input) Normalized() Input {
	i.Reasons = i.Reasons.Normalized()
	if i.Comment != nil {
		trimmed := strings.TrimSpace(*i.Comment)
		i.Comment = nil
		if trimmed != "" {
			i.Comment = &trimmed
		}
	}
	return i
}

func (i Input) Valid() bool {
	if i.Ratings.Overall != Satisfied && i.Ratings.Overall != Dissatisfied {
		return false
	}
	if !validReasons(i.Ratings.Speed, i.Reasons.Speed, speedReasons) ||
		!validReasons(i.Ratings.Quality, i.Reasons.Quality, qualityReasons) ||
		!validReasons(i.Ratings.Communication, i.Reasons.Communication, communicationReasons) {
		return false
	}
	return i.Comment == nil || (!strings.ContainsRune(*i.Comment, 0) && utf8.RuneCountInString(*i.Comment) <= 2000)
}

func validReasons(verdict Verdict, selected, allowed []string) bool {
	switch verdict {
	case Satisfied:
		return len(selected) == 0
	case Dissatisfied:
		return len(selected) > 0 && !slices.ContainsFunc(selected, func(code string) bool {
			return !slices.Contains(allowed, code)
		})
	default:
		return false
	}
}

type Submission struct {
	ID        string    `json:"id"`
	TicketID  string    `json:"ticketId"`
	Ratings   Ratings   `json:"ratings"`
	Reasons   Reasons   `json:"reasons"`
	Comment   *string   `json:"comment"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type DimensionAggregate struct {
	SatisfiedCount    int64    `json:"satisfiedCount"`
	DissatisfiedCount int64    `json:"dissatisfiedCount"`
	SatisfactionRate  *float64 `json:"satisfactionRate"`
}

func NewDimensionAggregate(count, satisfied int64) DimensionAggregate {
	result := DimensionAggregate{SatisfiedCount: satisfied, DissatisfiedCount: count - satisfied}
	if count > 0 {
		rate := 100 * float64(satisfied) / float64(count)
		result.SatisfactionRate = &rate
	}
	return result
}

type Dimensions struct {
	Speed         DimensionAggregate `json:"speed"`
	Quality       DimensionAggregate `json:"quality"`
	Communication DimensionAggregate `json:"communication"`
	Overall       DimensionAggregate `json:"overall"`
}

type Aggregate struct {
	Count            int64      `json:"count"`
	SatisfiedCount   int64      `json:"satisfiedCount"`
	SatisfactionRate *float64   `json:"satisfactionRate"`
	Dimensions       Dimensions `json:"dimensions"`
}

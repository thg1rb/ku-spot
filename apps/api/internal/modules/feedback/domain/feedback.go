package domain

import (
	"strings"
	"time"
	"unicode/utf8"
)

type Ratings struct {
	Speed         int `json:"speed"`
	Quality       int `json:"quality"`
	Communication int `json:"communication"`
	Overall       int `json:"overall"`
}

type Input struct {
	Ratings Ratings `json:"ratings"`
	Comment *string `json:"comment"`
}

func (i Input) Normalized() Input {
	if i.Comment == nil {
		return i
	}
	trimmed := strings.TrimSpace(*i.Comment)
	if trimmed == "" {
		i.Comment = nil
		return i
	}
	i.Comment = &trimmed
	return i
}

func (i Input) Valid() bool {
	for _, r := range []int{i.Ratings.Speed, i.Ratings.Quality, i.Ratings.Communication, i.Ratings.Overall} {
		if r < 1 || r > 5 {
			return false
		}
	}
	return i.Comment == nil || (!strings.ContainsRune(*i.Comment, 0) && utf8.RuneCountInString(*i.Comment) <= 2000)
}

type Submission struct {
	ID        string    `json:"id"`
	TicketID  string    `json:"ticketId"`
	Ratings   Ratings   `json:"ratings"`
	Comment   *string   `json:"comment"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Dimensions struct {
	Speed         *float64 `json:"speed"`
	Quality       *float64 `json:"quality"`
	Communication *float64 `json:"communication"`
	Overall       *float64 `json:"overall"`
}

type Aggregate struct {
	Count      int64      `json:"count"`
	Average    *float64   `json:"average"`
	Dimensions Dimensions `json:"dimensions"`
}

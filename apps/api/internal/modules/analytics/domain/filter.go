package domain

import "strings"

type Filter struct {
	Period, DepartmentQ, CampusID string
}

func (f Filter) Days() (int, bool) {
	switch f.Period {
	case "all":
		return 0, true
	case "7d":
		return 7, true
	case "30d":
		return 30, true
	default:
		return 0, false
	}
}

func (f Filter) Valid() bool {
	_, valid := f.Days()
	return valid && !strings.ContainsRune(f.DepartmentQ, 0)
}

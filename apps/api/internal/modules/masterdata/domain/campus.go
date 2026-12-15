package domain

import (
	"errors"
	"regexp"
	"strings"
)

var (
	ErrCampusRequired    = errors.New("campus is required")
	ErrCampusUnavailable = errors.New("campus is unavailable")
	ErrCampusCode        = errors.New("campus code must have 1–24 letters, digits, underscores, or hyphens")
	ErrCampusBounds      = errors.New("campus bounds must contain the center and stored coordinates")
	ErrCampusZoom        = errors.New("campus default zoom must be between 1 and 22")
	campusCode           = regexp.MustCompile("^[A-Z0-9][A-Z0-9_-]{0,23}$")
)

type Campus struct {
	ID                   string
	Code                 string
	NameTH, NameEN       string
	CenterLat, CenterLng float64
	MinLat, MaxLat       float64
	MinLng, MaxLng       float64
	DefaultZoom          int
	IsActive             bool
}

func (c Campus) Contains(lat, lng float64) bool {
	return lat >= c.MinLat && lat <= c.MaxLat && lng >= c.MinLng && lng <= c.MaxLng
}

func (c *Campus) Normalize() error {
	c.Code = strings.ToUpper(strings.TrimSpace(c.Code))
	if !campusCode.MatchString(c.Code) {
		return ErrCampusCode
	}
	if err := normalizeName(&c.NameTH, 200); err != nil {
		return err
	}
	if err := normalizeName(&c.NameEN, 200); err != nil {
		return err
	}
	if !(c.MinLat >= -90 && c.MaxLat <= 90 && c.MinLat < c.MaxLat &&
		c.MinLng >= -180 && c.MaxLng <= 180 && c.MinLng < c.MaxLng &&
		c.Contains(c.CenterLat, c.CenterLng)) {
		return ErrCampusBounds
	}
	if c.DefaultZoom < 1 || c.DefaultZoom > 22 {
		return ErrCampusZoom
	}
	return nil
}

func (c Campus) Snapshot() map[string]any {
	return map[string]any{
		"code": c.Code, "nameTh": c.NameTH, "nameEn": c.NameEN,
		"centerLat": c.CenterLat, "centerLng": c.CenterLng, "defaultZoom": c.DefaultZoom,
		"minLat": c.MinLat, "maxLat": c.MaxLat, "minLng": c.MinLng, "maxLng": c.MaxLng,
		"isActive": c.IsActive,
	}
}

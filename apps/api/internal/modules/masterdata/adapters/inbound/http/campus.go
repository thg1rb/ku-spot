package http

import (
	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type campus struct {
	ID          string  `json:"id"`
	Code        string  `json:"code"`
	NameTH      string  `json:"nameTh"`
	NameEN      string  `json:"nameEn"`
	CenterLat   float64 `json:"centerLat"`
	CenterLng   float64 `json:"centerLng"`
	MinLat      float64 `json:"minLat"`
	MaxLat      float64 `json:"maxLat"`
	MinLng      float64 `json:"minLng"`
	MaxLng      float64 `json:"maxLng"`
	DefaultZoom int     `json:"defaultZoom"`
	IsActive    bool    `json:"isActive"`
}

func asCampus(c domain.Campus) campus { return campus(c) }

type campusFields struct {
	Code        field[string]  `json:"code"`
	NameTH      field[string]  `json:"nameTh"`
	NameEN      field[string]  `json:"nameEn"`
	CenterLat   field[float64] `json:"centerLat"`
	CenterLng   field[float64] `json:"centerLng"`
	MinLat      field[float64] `json:"minLat"`
	MaxLat      field[float64] `json:"maxLat"`
	MinLng      field[float64] `json:"minLng"`
	MaxLng      field[float64] `json:"maxLng"`
	DefaultZoom field[int]     `json:"defaultZoom"`
}

func (f campusFields) empty() bool { return f == (campusFields{}) }

func (f campusFields) apply(c *domain.Campus) {
	f.Code.apply(&c.Code)
	f.NameTH.apply(&c.NameTH)
	f.NameEN.apply(&c.NameEN)
	f.CenterLat.apply(&c.CenterLat)
	f.CenterLng.apply(&c.CenterLng)
	f.MinLat.apply(&c.MinLat)
	f.MaxLat.apply(&c.MaxLat)
	f.MinLng.apply(&c.MinLng)
	f.MaxLng.apply(&c.MaxLng)
	f.DefaultZoom.apply(&c.DefaultZoom)
}

type campusPatch struct {
	campusFields
	activeField
}

func decodeCampusCreate(c fiber.Ctx) (campusFields, error) {
	input, err := decode[campusFields](c)
	if err != nil {
		return input, err
	}
	if input.Code.value == nil || input.NameTH.value == nil || input.NameEN.value == nil ||
		input.CenterLat.value == nil || input.CenterLng.value == nil ||
		input.MinLat.value == nil || input.MaxLat.value == nil || input.MinLng.value == nil ||
		input.MaxLng.value == nil || input.DefaultZoom.value == nil {
		return input, apperror.New(422, "VALIDATION_ERROR", "Campus names, code, coordinates, and zoom are required.")
	}
	return input, nil
}

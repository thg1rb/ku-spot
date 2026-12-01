package application

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/templates"
)

func TestOptimizeEvidenceDimensions(t *testing.T) {
	for _, format := range []string{"png", "jpeg"} {
		t.Run(format, func(t *testing.T) {
			in := image.NewNRGBA(image.Rect(0, 0, 200, 2160))
			var raw bytes.Buffer
			var err error
			if format == "png" {
				err = png.Encode(&raw, in)
			} else {
				err = jpeg.Encode(&raw, in, nil)
			}
			if err != nil {
				t.Fatal(err)
			}
			data, _, mimeType, err := optimizeImage(t.Context(), raw.Bytes(), "image/"+format)
			if err != nil {
				t.Fatal(err)
			}
			cfg, actual, err := image.DecodeConfig(bytes.NewReader(data))
			if err != nil || cfg.Width != 100 || cfg.Height != 1080 || mimeType != "image/"+actual || actual != format {
				t.Fatalf("unexpected image %v %s: %v", cfg, actual, err)
			}
		})
	}
}

type evidenceReaderFunc func(context.Context, string) ([]byte, string, error)

func (f evidenceReaderFunc) ReadBoundActivityImage(ctx context.Context, id string) ([]byte, string, error) {
	return f(ctx, id)
}

type evidenceSenderFunc func(context.Context, email.Message) error

func (f evidenceSenderFunc) Send(ctx context.Context, msg email.Message) error { return f(ctx, msg) }

func TestEvidenceFallbackStillSends(t *testing.T) {
	const url = "https://ku.example/tickets/TKT-2026-00001"
	const id = "4e3b0000-0000-0000-0000-000000000001"
	const preview = "/api/v1/media/activity-images/" + id
	row := domain.Delivery{
		ID: "row", EventType: domain.DepartmentAction, BodyPreview: url,
		Payload: []byte(`{"ticketNumber":"TKT-2026-00001","baseURL":"https://ku.example","ctaURL":"` + url +
			`","departmentName":"Facilities","activityAt":"2026-12-01T18:00:00Z","activitySummary":"<script>\nNote","evidenceImages":[{"id":"` +
			id + `","previewUrl":"` + preview + `"}]}`),
	}
	for name, reader := range map[string]EvidenceImageReader{
		"no reader": nil,
		"missing": evidenceReaderFunc(func(context.Context, string) ([]byte, string, error) {
			return nil, "", errors.New("not found")
		}),
		"invalid data": evidenceReaderFunc(func(context.Context, string) ([]byte, string, error) {
			return []byte("invalid"), "image/png", nil
		}),
	} {
		t.Run(name, func(t *testing.T) {
			delivered := false
			svc := New(nil, evidenceSenderFunc(func(_ context.Context, msg email.Message) error {
				delivered = true
				if len(msg.InlineImages) != 0 || !strings.Contains(msg.TextBody, preview) ||
					!strings.Contains(msg.HTMLBody, "เปิดดูรูปภาพประกอบ #1") || strings.Contains(msg.HTMLBody, "<script>") ||
					!strings.Contains(msg.HTMLBody, "&lt;script&gt;<br>Note") ||
					strings.Count(msg.HTMLBody, "กำลังดำเนินการ") != 1 || !strings.Contains(msg.TextBody, "2 ธ.ค. 2569, 01:00 น.") ||
					strings.Contains(msg.HTMLBody, "IN_PROGRESS") {
					t.Fatal("incorrect fallback content")
				}
				return nil
			}), "https://ku.example")
			svc.SetEvidenceReader(reader)
			if err := svc.send(t.Context(), row); err != nil || !delivered {
				t.Fatalf("delivery=%v: %v", delivered, err)
			}
		})
	}
	t.Run("byte budget", func(t *testing.T) {
		var raw bytes.Buffer
		if err := png.Encode(&raw, image.NewNRGBA(image.Rect(0, 0, 10, 10))); err != nil {
			t.Fatal(err)
		}
		svc := New(nil, nil, "https://ku.example")
		svc.SetEvidenceReader(evidenceReaderFunc(func(context.Context, string) ([]byte, string, error) {
			return raw.Bytes(), "image/png", nil
		}))
		images, cids := svc.prepareImages(t.Context(), row, 1)
		if len(images) != 0 || len(cids) != 0 {
			t.Fatal("attachment exceeded the byte budget")
		}

		optimized, _, _, err := optimizeImage(t.Context(), raw.Bytes(), "image/png")
		if err != nil {
			t.Fatal(err)
		}
		encodedSize := encodedInlineSize(len(optimized))
		if len(optimized) >= encodedSize {
			t.Fatalf("optimized image size %d must be below MIME size %d", len(optimized), encodedSize)
		}
		images, cids = svc.prepareImages(t.Context(), row, encodedSize-1)
		if len(images) != 0 || len(cids) != 0 {
			t.Fatal("embedded an image whose raw bytes fit but MIME bytes exceed the budget")
		}
		_, rich, err := templates.RenderWithImages(row.EventType, "Progress", url, row.Payload, cids)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(rich, `href="https://ku.example`+preview+`"`) {
			t.Fatal("expected a preview link for the skipped image")
		}

		images, cids = svc.prepareImages(t.Context(), row, encodedSize)
		if len(images) != 1 || cids[id] == "" || images[0].ContentID != cids[id] {
			t.Fatal("expected inline evidence at the exact MIME budget")
		}
		_, rich, err = templates.RenderWithImages(row.EventType, "Progress", url, row.Payload, cids)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(rich, `src="cid:`+cids[id]+`"`) {
			t.Fatal("expected the image to render inline at the exact MIME budget")
		}
	})
}

package application

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

const (
	inlineByteBudget       = 8 << 20 // MIME-encoded bytes, leaving room for the message bodies.
	mimePartHeaderOverhead = 512
)

type EvidenceImageReader interface {
	ReadBoundActivityImage(ctx context.Context, imageID string) (data []byte, mimeType string, err error)
}

// SetEvidenceReader wires the optional media boundary before the worker starts.
func (s *Service) SetEvidenceReader(reader EvidenceImageReader) { s.evidence = reader }

func (s *Service) prepareImages(ctx context.Context, row domain.Delivery, budget int) ([]email.InlineImage, map[string]string) {
	if s.evidence == nil || (row.EventType != domain.Resolved && row.EventType != domain.DepartmentAction) {
		return nil, nil
	}
	var snapshot struct {
		EvidenceImages []domain.EvidenceImage `json:"evidenceImages"`
	}
	if json.Unmarshal(row.Payload, &snapshot) != nil {
		return nil, nil // Rendering handles malformed snapshots.
	}
	imageCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	images := make([]email.InlineImage, 0, len(snapshot.EvidenceImages))
	cids := make(map[string]string, len(snapshot.EvidenceImages))
	for _, img := range snapshot.EvidenceImages {
		id, err := uuid.Parse(img.ID)
		if err != nil || id == uuid.Nil || id.String() != img.ID || cids[img.ID] != "" {
			continue
		}
		if imageCtx.Err() != nil || budget == 0 {
			slog.WarnContext(ctx, "remaining email evidence uses preview links",
				"notification_id", row.ID, "image_id", img.ID, "reason", "budget exhausted")
			break
		}
		image, encodedSize, ok := s.inlineEvidence(ctx, imageCtx, row.ID, img.ID, budget)
		if !ok {
			continue
		}
		images = append(images, image)
		cids[img.ID] = image.ContentID
		budget -= encodedSize
	}
	return images, cids
}

func (s *Service) inlineEvidence(ctx, imageCtx context.Context, deliveryID, imageID string, budget int) (email.InlineImage, int, bool) {
	raw, mimeType, err := s.evidence.ReadBoundActivityImage(imageCtx, imageID)
	if err != nil {
		slog.WarnContext(ctx, "email evidence uses preview link",
			"notification_id", deliveryID, "image_id", imageID, "reason", "read failed")
		return email.InlineImage{}, 0, false
	}
	data, extension, processedType, err := optimizeImage(imageCtx, raw, mimeType)
	encodedSize := encodedInlineSize(len(data))
	if err != nil || encodedSize > budget {
		slog.WarnContext(ctx, "email evidence uses preview link",
			"notification_id", deliveryID, "image_id", imageID, "reason", "image processing or size budget")
		return email.InlineImage{}, 0, false
	}
	cid := "evidence-" + imageID + "@ku-spot.local"
	return email.InlineImage{
		ContentID: cid, FileName: imageID + extension, MIMEType: processedType, Data: data,
	}, encodedSize, true
}

func encodedInlineSize(rawBytes int) int {
	const lineLength = 76
	encoded := base64.StdEncoding.EncodedLen(rawBytes)
	crlfBytes := 0
	// The MIME writer adds CRLF between lines.
	if encoded > lineLength {
		crlfBytes = ((encoded - 1) / lineLength) * 2
	}
	return encoded + crlfBytes + mimePartHeaderOverhead
}

type imageInput struct {
	context.Context
	*bytes.Reader
}

func (r imageInput) Read(p []byte) (int, error) {
	if err := r.Err(); err != nil {
		return 0, err
	}
	return r.Reader.Read(p)
}

type imageOutput struct {
	context.Context
	bytes.Buffer
}

func (w *imageOutput) Write(p []byte) (int, error) {
	if err := w.Err(); err != nil {
		return 0, err
	}
	return w.Buffer.Write(p)
}

func optimizeImage(ctx context.Context, raw []byte, mimeType string) ([]byte, string, string, error) {
	const longestEdge = 1080
	input := imageInput{ctx, bytes.NewReader(raw)}
	cfg, format, err := image.DecodeConfig(input)
	if err != nil {
		return nil, "", "", err
	}
	if (format != "jpeg" && format != "png") || mimeType != "image/"+format ||
		cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 10000 || cfg.Height > 10000 || cfg.Width*cfg.Height > 40_000_000 {
		return nil, "", "", errors.New("invalid email evidence image")
	}
	input.Reset(raw)
	src, _, err := image.Decode(input)
	if err != nil {
		return nil, "", "", err
	}
	width, height := cfg.Width, cfg.Height
	resized := max(width, height) > longestEdge
	if resized {
		img, err := downscale(ctx, src, max(1, width*longestEdge/max(width, height)), max(1, height*longestEdge/max(width, height)))
		if err != nil {
			return nil, "", "", err
		}
		src = img
	}
	return encodeEvidenceImage(ctx, raw, src, format, resized)
}

func encodeEvidenceImage(ctx context.Context, raw []byte, src image.Image, format string, resized bool) ([]byte, string, string, error) {
	jpg := imageOutput{Context: ctx}
	opaque, hasOpacity := src.(interface{ Opaque() bool })
	keepTransparency := format == "png" && (!hasOpacity || !opaque.Opaque())
	if !keepTransparency {
		if err := jpeg.Encode(&jpg, src, &jpeg.Options{Quality: 82}); err != nil {
			return nil, "", "", err
		}
	}
	if format == "png" {
		encoded, err := originalOrResizedPNG(ctx, src, raw, resized)
		if err != nil {
			return nil, "", "", err
		}
		if keepTransparency || len(encoded) < jpg.Len() {
			return encoded, ".png", "image/png", nil
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, "", "", err
	}
	return jpg.Bytes(), ".jpg", "image/jpeg", nil
}

func originalOrResizedPNG(ctx context.Context, img image.Image, raw []byte, resized bool) ([]byte, error) {
	if !resized {
		return raw, ctx.Err()
	}
	encoded := imageOutput{Context: ctx}
	if err := png.Encode(&encoded, img); err != nil {
		return nil, err
	}
	return encoded.Bytes(), ctx.Err()
}

func downscale(ctx context.Context, src image.Image, width, height int) (*image.NRGBA, error) {
	bounds := src.Bounds()
	result := image.NewNRGBA(image.Rect(0, 0, width, height))
	// Sample the center of each output pixel's source area.
	for y := range height {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		sy := bounds.Min.Y + (2*y+1)*bounds.Dy()/(2*height)
		for x := range width {
			sx := bounds.Min.X + (2*x+1)*bounds.Dx()/(2*width)
			result.Set(x, y, src.At(sx, sy))
		}
	}
	return result, nil
}

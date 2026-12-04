package application

import (
	"errors"
	"strings"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
)

func TestRejectionReason(t *testing.T) {
	atLimit := strings.Repeat("𐀀", 1000)
	for _, tc := range []struct {
		name, input, want string
		wantErr           error
	}{
		{name: "trim Unicode whitespace", input: "\u00a0ทดสอบ\u0085", want: "ทดสอบ"},
		{name: "blank", input: " \n", wantErr: domain.ErrReasonRequired},
		{name: "exact Unicode limit", input: " " + atLimit, want: atLimit},
		{name: "above Unicode limit", input: atLimit + "ก", wantErr: domain.ErrInvalid},
		{name: "contains NUL", input: "reason\x00", wantErr: domain.ErrInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := rejectionReason(tc.input)
			if !errors.Is(err, tc.wantErr) || got != tc.want {
				t.Fatalf("reason returned %d bytes and %v, wanted %d bytes and %v", len(got), err, len(tc.want), tc.wantErr)
			}
		})
	}
}

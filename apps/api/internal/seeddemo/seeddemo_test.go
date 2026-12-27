package seeddemo

import "testing"

const datasetPath = "../../../../seeds/demo/dataset.json"
const imagesPath = "../../../../seeds/demo/images"

func TestShowcase(t *testing.T) {
	d, err := Load(datasetPath, imagesPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Users) != 12 || len(d.Tickets) != 18 || len(d.Reports) != 30 || len(d.AffectedUsers) != 36 {
		t.Fatal("unexpected fixture counts")
	}
}

func TestHosts(t *testing.T) {
	for _, host := range []string{"localhost", "127.0.0.1", "[::1]", "db", "remote.example", "localhost.evil"} {
		dsn := "postgres://user@" + host + "/test"
		if (ValidateHost(dsn, false) == nil) != (host != "remote.example" && host != "localhost.evil") {
			t.Errorf("unexpected guard result for %s", host)
		}
		if err := ValidateHost(dsn, true); err != nil {
			t.Error(err)
		}
	}
}

package main

import "testing"

func TestTitleGameID(t *testing.T) {
	cases := map[string]string{
		"하이로우 프로 경기장 [24]번방": "highlow2",
		"한게임 7포커":            "poker7",
		"한게임 바둑이 한판":         "baduki",
		"한게임 듀얼포커":           "duelpoker",
		"한게임 라스베가스 포커":       "laspoker",
		"한게임 섯다":             "seotda",
		"한게임 홀덤":             "holdem",
		"한게임포커":              "",
		"":                   "",
	}
	for title, want := range cases {
		if got := titleGameID(title); got != want {
			t.Errorf("titleGameID(%q) = %q, want %q", title, got, want)
		}
	}
}

package main

import "strings"

// Title-based card-game classification.
//
// The new Hangame Unity client ships a single HangamePoker.exe for every card
// game, so the image name cannot tell the type. The main window title can,
// e.g. "하이로우 프로 경기장 [24]번방" -> highlow2. Unknown titles return ""
// and the seat stays at the generic "hangame" id (shown as "(?)").
var titleGameRules = []struct {
	id  string
	kws []string
}{
	{"highlow2", []string{"하이로우"}},
	{"baduki", []string{"바둑이"}},
	{"duelpoker", []string{"듀얼포커", "듀얼"}},
	{"laspoker", []string{"라스베가스", "라스"}},
	{"poker7", []string{"7포커", "세븐포커", "포커7"}},
	{"seotda", []string{"섯다"}},
	{"holdem", []string{"홀덤"}},
}

func titleGameID(title string) string {
	s := strings.ToLower(strings.TrimSpace(title))
	if s == "" {
		return ""
	}
	s = strings.NewReplacer(" ", "", "\t", "").Replace(s)
	for _, r := range titleGameRules {
		for _, kw := range r.kws {
			if strings.Contains(s, kw) {
				return r.id
			}
		}
	}
	return ""
}

func gameEntryByID(gp *hgProfile, id string) *gameEntry {
	if gp == nil || id == "" {
		return nil
	}
	for i := range gp.Games {
		if gp.Games[i].ID == id {
			return &gp.Games[i]
		}
	}
	return nil
}

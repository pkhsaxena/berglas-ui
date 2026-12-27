//go:build !darwin

package main

import (
	"errors"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// setClipboard puts text on the clipboard through Wails; "" clears it.
// Unlike the macOS version (clipboard_darwin.go) the copy is NOT marked
// private: clipboard managers and history (Windows' Win+V, Linux clipboard
// managers) may keep it. universal is ignored: there is no Universal
// Clipboard off macOS. Marking copies private here is a next step.
func setClipboard(text string, universal bool) error {
	app := application.Get()
	if app == nil {
		return errors.New("couldn't write the clipboard: the app isn't running")
	}
	if !app.Clipboard.SetText(text) {
		return errors.New("couldn't write the clipboard")
	}
	return nil
}

// clipboardText is the clipboard's text. A failed read is an error, not "":
// the auto-clear compares the clipboard with what was copied, and must not
// take a failed read for "already changed" without saying so.
func clipboardText() (string, error) {
	app := application.Get()
	if app == nil {
		return "", errors.New("couldn't read the clipboard: the app isn't running")
	}
	text, ok := app.Clipboard.Text()
	if !ok {
		return "", errors.New("couldn't read the clipboard")
	}
	return text, nil
}

// clipboardTypes lists what the clipboard holds. Only the self-test asks,
// and only macOS pasteboard types are known, so off macOS it says so.
func clipboardTypes() []string { return []string{"(clipboard types are only listed on macOS)"} }

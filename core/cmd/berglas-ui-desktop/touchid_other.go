//go:build !darwin

package main

import "errors"

// errNoOSCheck is why unlocking can't ask the system here: Touch ID
// (LocalAuthentication) is macOS only, and nothing stands in for it yet
// (Windows Hello, polkit). It is never a pass.
var errNoOSCheck = errors.New("this system has no OS check for berglas-ui to ask (Touch ID is macOS only)")

// canAuthenticate is false: there is no OS check to ask. The core then
// reports auth:false, and the page's lock only hides the screen and says so
// (useLock's "none" mode) instead of claiming to check who you are.
func canAuthenticate() bool { return false }

// authenticate never passes: with canAuthenticate false nothing should call
// it, and if something does, it fails with the reason.
func authenticate(string) (bool, error) { return false, errNoOSCheck }

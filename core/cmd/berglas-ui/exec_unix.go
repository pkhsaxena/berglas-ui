//go:build unix

package main

import "syscall"

// execProgram replaces this process with the program, as berglas exec does:
// signals, stdin and the exit code are the program's own.
func execProgram(path string, argv, env []string) error {
	return syscall.Exec(path, argv, env)
}

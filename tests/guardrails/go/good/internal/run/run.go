// Package run is the only package allowed to import os/exec. Programs are a closed set of constants, and
// arguments are passed as argv, never through a shell.
package run

import (
	"context"
	"os/exec"
)

// Program is a program this code may run. Add new ones here, where review sees them.
type Program string

const Git Program = "git"

// Run runs p with args as separate argv entries.
func Run(ctx context.Context, p Program, args ...string) error {
	return exec.CommandContext(ctx, string(p), args...).Run()
}

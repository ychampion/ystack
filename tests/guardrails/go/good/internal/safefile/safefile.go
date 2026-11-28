// Package safefile is the only package allowed to call os.WriteFile and os.Create.
package safefile

import (
	"errors"
	"os"
	"path/filepath"
)

// Write writes data to dir/name atomically with mode 0600: a temp file in the same directory, synced, then
// renamed over the target (a rename replaces a symlink at the target instead of following it).
func Write(dir, name string, data []byte) (err error) {
	if name == "" || name != filepath.Base(name) || name == "." || name == ".." {
		return errors.New("safefile: name must be a plain file name")
	}
	f, err := os.CreateTemp(dir, ".tmp-*") // created with mode 0600
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = os.Remove(f.Name())
		}
	}()
	if _, err = f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(dir, name))
}

package fixtures

import (
	"net"
	"os/exec"
	"testing"
)

func TestServer(t *testing.T) {
	// ruleid: fixed-resource-in-test-go
	ln, _ := net.Listen("tcp", "127.0.0.1:8080")
	// ok: fixed-resource-in-test-go
	ln2, _ := net.Listen("tcp", "127.0.0.1:0")
	// ruleid: fixed-resource-in-test-go
	state := "/tmp/server-state"
	// ruleid: fixed-resource-in-test-go
	_ = exec.Command("docker", "run", "--name", "test-db", "postgres").Run()
	// ok: fixed-resource-in-test-go
	dir := t.TempDir()
	_, _, _, _ = ln, ln2, state, dir
}

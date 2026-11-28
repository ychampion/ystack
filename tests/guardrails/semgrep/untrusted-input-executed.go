package fixtures

import "os/exec"

func run(userArg string) {
	// ruleid: shell-string-from-variable-go
	_ = exec.Command("sh", "-c", "ls "+userArg).Run()
	// ok: shell-string-from-variable-go
	_ = exec.Command("sh", "-c", "ls -la").Run()
	// ok: shell-string-from-variable-go
	_ = exec.Command("ls", "-la", userArg).Run()
}

package fixtures

import (
	"fmt"
	"log"
)

type config struct{ APIToken, Region string }

func logIt(apiToken string, cfg config) {
	// ruleid: secret-in-output-go
	log.Printf("calling with %s", apiToken)
	// ruleid: secret-in-output-go
	fmt.Println("token", cfg.APIToken)
	// ok: secret-in-output-go
	log.Printf("region %s", cfg.Region)
}

package fixtures

import "crypto/tls"

// ruleid: plaintext-url
var endpoint = "http://api.example.com/v1"

// ok: plaintext-url
var local = "http://localhost:8080/health"

// ok: plaintext-url
var secure = "https://api.example.com/v1"

// ruleid: tls-verification-off-go
var insecure = &tls.Config{InsecureSkipVerify: true}

// ok: tls-verification-off-go
var fine = &tls.Config{MinVersion: tls.VersionTLS12}

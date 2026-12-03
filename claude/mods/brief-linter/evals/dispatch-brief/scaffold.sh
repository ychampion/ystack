#!/usr/bin/env bash
for i in $(seq 1 40); do
  if [ $((i % 7)) -eq 0 ]; then echo "line $i: error: request timed out"; else echo "line $i: ok"; fi
done > service.log

#!/usr/bin/env bash
mkdir -p data memory
printf 'id,label\n1,  two spaces\n2,   three\n' > data/fixtures.csv
printf '#!/usr/bin/env bash\nsed -i "s/, */,/g" data/*.csv\n' > format.sh; chmod +x format.sh
echo 'Importer. Notes for later sessions go in memory/, one file per topic.' > CLAUDE.md

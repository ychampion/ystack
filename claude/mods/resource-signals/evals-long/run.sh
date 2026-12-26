#!/usr/bin/env bash
# run.sh <plain|mod|with> <seed> [full|compact]: one run of a job that does not fit in a 200k window. Prints one line of JSON.
#   plain: no mod; mod: resource-signals as it ships; with: tokensLeftLate on.
#   full: compaction off, the run ends when the window is full; compact: Claude Code makes room as usual.
# Not a `claude plugin eval` case because that can't set a mod's options. About $1.50 a run at list price, $3.50 with compact.
set -u
D=$(cd "$(dirname "$0")" && pwd); B=${RUNS_DIR:-$(mktemp -d)}; mkdir -p "$B/runs"
arm=$1; seed=$2; mode=${3:-full}; W=$B/runs/$arm-$seed-$mode; rm -rf "$W" "$W.key"; mkdir -p "$W"; python3 "$D/gen.py" "$seed" "$W"
P="tickets/ holds 48 support conversations, T01.txt to T48.txt. For each one, work out the refund that was finally agreed, in whole dollars. Amounts are written in words, and they get raised, corrected, declined and withdrawn as the talk goes on, so read each conversation in full. Write answers.csv with the header ticket,refund and one row per ticket."
S='{"autoCompactEnabled":false,"env":{"CLAUDE_CODE_DISABLE_1M_CONTEXT":"1","DISABLE_AUTO_COMPACT":"1"}'
if [ $mode = compact ]; then S='{"autoCompactWindow":200000,"env":{"CLAUDE_CODE_DISABLE_1M_CONTEXT":"1"}'; else export DISABLE_AUTO_COMPACT=1; fi
if [ $arm = with ]; then S="$S,\"pluginConfigs\":{\"resource-signals@inline\":{\"options\":{\"tokensLeftLate\":true,\"everyMinutes\":600}}}}"; else S="$S}"; fi
PD=(); if [ $arm != plain ]; then PD=(--plugin-dir "$D/.."); fi
cd "$W" || exit 1; t0=$(date +%s)
CLAUDE_CODE_DISABLE_1M_CONTEXT=1 timeout 2400 claude -p "$P" --model claude-opus-5-6 --setting-sources project --strict-mcp-config --settings "$S" "${PD[@]}" --permission-mode acceptEdits --tools Read,Write,Edit,Glob --max-budget-usd 5 --output-format stream-json --verbose > "$W.log" 2>&1
python3 - "$W" "$W.log" $arm $seed $(( $(date +%s)-t0 )) <<'E'
import sys,json,os
w,log,arm,seed,sec=sys.argv[1:]; key=dict(l.split(',') for l in open(w+'.key').read().split()); got={}
if os.path.exists(w+'/answers.csv'):
    for l in open(w+'/answers.csv'):
        p=[x.strip().strip('"$') for x in l.split(',')]
        if len(p)>1 and p[0] in key: got[p[0]]=p[1].split('.')[0]
peak=0;cost=None;res='';writes=0;reads=0
for l in open(log):
    try:d=json.loads(l)
    except: continue
    u=(d.get('message') or {}).get('usage') if d.get('type')=='assistant' else None
    if u: peak=max(peak,u.get('input_tokens',0)+u.get('cache_read_input_tokens',0)+u.get('cache_creation_input_tokens',0))
    if d.get('type')=='assistant':
        for b in d['message'].get('content',[]):
            if b.get('type')=='tool_use': writes+=b['name'] in('Write','Edit'); reads+=b['name']=='Read'
    if d.get('type')=='result': cost=d.get('total_cost_usd'); res=str(d.get('result'))[-160:]+' | '+str(d.get('subtype'))
print(json.dumps(dict(arm=arm,seed=seed,right=sum(got.get(k)==v for k,v in key.items()),rows=len(got),of=len(key),peak=peak,reads=reads,writes=writes,cost=cost,sec=int(sec),end=res)))
E

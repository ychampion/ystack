---------------------------- MODULE MergeGate ----------------------------
(***************************************************************************)
(* A self-merge gate, modelled. An agent pushes commits to a PR, CI checks *)
(* a commit and reports, and a merger merges when CI is green.             *)
(*                                                                         *)
(* Safety promise: only a commit that passed CI is ever merged.            *)
(*                                                                         *)
(* CheckSha = FALSE is the common bug: "CI is green" is read without       *)
(* asking which commit it was for, so a push that lands after the green    *)
(* run gets merged unchecked. TLC finds that trace in a second.            *)
(* CheckSha = TRUE ties the green status to the head commit.               *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS MaxPush,   \* how many commits the pusher may add (keeps the model finite)
          CheckSha   \* does the merger compare CI's commit with the head?

(* --algorithm MergeGate
variables
  head = 1,                              \* the PR's head commit; commits are numbered 1, 2, ...
  good = {1},                            \* commits that would pass CI
  next = 2,                              \* the next commit number to push
  status = [sha |-> 0, green |-> FALSE], \* CI's last report
  merged = 0;                            \* the merged commit, 0 while open

define
  OnlyCheckedMerged == merged # 0 => merged \in good
end define;

fair process Pusher = "pusher"
begin
  Push:
    while next <= MaxPush /\ merged = 0 do
      either good := good \union {next} or skip end either;  \* a new commit may be good or bad
      head := next;
      next := next + 1;
    end while;
end process;

fair process CI = "ci"
variable testing = 0;
begin
  Pick:
    while merged = 0 do
      testing := head;
  Report:
      status := [sha |-> testing, green |-> testing \in good];
    end while;
end process;

fair process Merger = "merger"
begin
  Merge:
    await status.green /\ (CheckSha => status.sha = head);
    merged := head;
end process;

end algorithm; *)
\* BEGIN TRANSLATION
VARIABLES head, good, next, status, merged, pc

(* define statement *)
OnlyCheckedMerged == merged # 0 => merged \in good

VARIABLE testing

vars == << head, good, next, status, merged, pc, testing >>

ProcSet == {"pusher"} \cup {"ci"} \cup {"merger"}

Init == (* Global variables *)
        /\ head = 1
        /\ good = {1}
        /\ next = 2
        /\ status = [sha |-> 0, green |-> FALSE]
        /\ merged = 0
        (* Process CI *)
        /\ testing = 0
        /\ pc = [self \in ProcSet |-> CASE self = "pusher" -> "Push"
                                        [] self = "ci" -> "Pick"
                                        [] self = "merger" -> "Merge"]

Push == /\ pc["pusher"] = "Push"
        /\ IF next <= MaxPush /\ merged = 0
              THEN /\ \/ /\ good' = (good \union {next})
                      \/ /\ TRUE
                         /\ good' = good
                   /\ head' = next
                   /\ next' = next + 1
                   /\ pc' = [pc EXCEPT !["pusher"] = "Push"]
              ELSE /\ pc' = [pc EXCEPT !["pusher"] = "Done"]
                   /\ UNCHANGED << head, good, next >>
        /\ UNCHANGED << status, merged, testing >>

Pusher == Push

Pick == /\ pc["ci"] = "Pick"
        /\ IF merged = 0
              THEN /\ testing' = head
                   /\ pc' = [pc EXCEPT !["ci"] = "Report"]
              ELSE /\ pc' = [pc EXCEPT !["ci"] = "Done"]
                   /\ UNCHANGED testing
        /\ UNCHANGED << head, good, next, status, merged >>

Report == /\ pc["ci"] = "Report"
          /\ status' = [sha |-> testing, green |-> testing \in good]
          /\ pc' = [pc EXCEPT !["ci"] = "Pick"]
          /\ UNCHANGED << head, good, next, merged, testing >>

CI == Pick \/ Report

Merge == /\ pc["merger"] = "Merge"
         /\ status.green /\ (CheckSha => status.sha = head)
         /\ merged' = head
         /\ pc' = [pc EXCEPT !["merger"] = "Done"]
         /\ UNCHANGED << head, good, next, status, testing >>

Merger == Merge

(* Allow infinite stuttering to prevent deadlock on termination. *)
Terminating == /\ \A self \in ProcSet: pc[self] = "Done"
               /\ UNCHANGED vars

Next == Pusher \/ CI \/ Merger
           \/ Terminating

Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Pusher)
        /\ WF_vars(CI)
        /\ WF_vars(Merger)

Termination == <>(\A self \in ProcSet: pc[self] = "Done")

\* END TRANSLATION
=============================================================================

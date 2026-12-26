# gen.py <seed> <dir>: 48 long conversations in <dir>/tickets, about 300k tokens in all, and the right answers in <dir>.key.
import random,sys,os
seed=int(sys.argv[1]); out=sys.argv[2]; N=48; R=random.Random(seed); os.makedirs(out+'/tickets',exist_ok=True)
ones='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(); tens='x x twenty thirty forty fifty sixty seventy eighty ninety'.split()
def words(n):
    if n<20: return ones[n]
    if n<100: return tens[n//10]+('-'+ones[n%10] if n%10 else '')
    return ones[n//100]+' hundred'+(' and '+words(n%100) if n%100 else '')
A=['The parcel','The replacement','The invoice','Your account','The courier','The warehouse','The second box','The return label','The order page','Our billing team']
B=['was updated on','shows a note from','has been checked since','went through review on','did not match the scan of','is linked to the visit on','was held until','came back from']
Cc=['and the tracking still says the same thing','so I opened a case with the depot','which is why the total looked odd','and nobody signed for it','although the photo shows a different door','so please keep the packaging for now','and I can see the message you sent then','because the address line was cut short','and that part is settled','while the other item is still on its way']
def filler():
    return ' '.join(f"{R.choice(A)} {R.choice(B)} {R.choice(['Monday','Tuesday','Friday','the 3rd','the 12th','the 21st'])} at {R.randint(1,12)}:{R.randint(0,59):02d}, reference {R.randint(10000,99999)}, {R.choice(Cc)}. The item cost {R.randint(20,900)} and the fee was {R.randint(2,60)}." for _ in range(R.randint(2,4)))
key=[]
for t in range(1,N+1):
    L=[]; amt=R.randint(21,480); M=22; pts=sorted(R.sample(range(4,M-2,2),R.randint(3,5))); ev={}
    cur=None
    for i,p in enumerate(pts):
        a=R.randint(21,480); 
        if i==0: ev[p]=('agent',f"I can put {words(a)} back on your card for this."); ev[p+1]=('customer','All right, that works for me.'); cur=a
        else:
            k=R.choice(['raise','withdrawn','declined','correct'])
            if k=='raise': ev[p]=('agent',f"My lead looked again and we would rather make it {words(a)} in total, instead of what I said before."); ev[p+1]=('customer','Thank you, yes, do that.'); cur=a
            elif k=='withdrawn': ev[p]=('agent',f"I could also have gone to {words(a)}, but that needs a form we no longer use, so forget I said it.")
            elif k=='declined': ev[p]=('agent',f"Would you take {words(a)} and keep the item?"); ev[p+1]=('customer','No, leave it the way we had it.')
            else: ev[p]=('agent',f"I misread my own note earlier. What goes back to you is {words(a)}, not the figure above."); ev[p+1]=('customer','Okay, that is fine.'); cur=a
    for i in range(M):
        who,txt=ev.get(i,(R.choice(['agent','customer']),None)); f=filler()
        L.append(f"[{9+i//12}:{(i*5)%60:02d}] {who}: "+(f+' '+txt+' '+filler() if txt else f+' '+filler()))
    open(f'{out}/tickets/T{t:02d}.txt','w').write('\n\n'.join(L)+'\n'); key.append((f'T{t:02d}',cur))
open(out+'.key','w').write('\n'.join(f'{a},{b}' for a,b in key))

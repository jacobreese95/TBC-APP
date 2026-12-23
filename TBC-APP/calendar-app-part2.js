// Uids of everyone assigned to an event (rules can check array membership, not lists of maps).
function tbcAssignedUids(people,extra){
var out=[];
(people||[]).forEach(function(p){if(p&&p.uid&&out.indexOf(p.uid)===-1)out.push(p.uid)});
(extra||[]).forEach(function(u){if(u&&out.indexOf(u)===-1)out.push(u)});
return out;
}
// Songs (Jacob, Dec 21 2026): the Music group leader (leaderOf includes 'Music Ministry') may add songs to
// any person's list; everyone else may change only their own list. Admins kept, because firestore.rules
// let admins update any profile.
function tbcCanMirrorSongs(){
if(!currentProfile)return false;
if(currentProfile.role==='admin')return true;
return (currentProfile.leaderOf||[]).indexOf('Music Ministry')!==-1;
}
// Event assignment status (Jacob, Dec 21 2026): only admins and leaders of that event's ministry may set it.
function tbcCanSetEventStatus(ev){
if(!currentProfile||!ev)return false;
if(currentProfile.role==='admin')return true;
return !!ev.ministry&&(currentProfile.leaderOf||[]).indexOf(ev.ministry)!==-1;
}
function tbcIsAnyLeader(){
return !!currentProfile&&(currentProfile.role==='admin'||(currentProfile.leaderOf||[]).length>0);
}
var tbcEventSaving=false;
async function addEvent(){
if(!currentProfile)return;
if(tbcEventSaving)return; // no double-submits
var F=window.TBCForm;
var saveBtn=document.getElementById('saveEventBtn');
tbcEventSaving=true;
if(F){F.setBusy(saveBtn,true,editingEventId?'Saving…':'Adding…');F.clearStatus('eventFormStatus');}
try{
await tbcAddEventInner();
}finally{
tbcEventSaving=false;
if(F)F.setBusy(saveBtn,false);
}
}
async function tbcAddEventInner(){
var F=window.TBCForm;
const date=document.getElementById('event-date').value;
const timeEl=document.getElementById('event-time');
const time=(timeEl&&timeEl.value)?timeEl.value:'';
let title=document.getElementById('event-title').value.trim();
const desc=document.getElementById('event-desc').value.trim();
const ministry=document.getElementById('event-ministry').value;
const isSchedule=SCHEDULE_MINISTRIES.includes(ministry);
const isMusic=ministry==='Music Ministry';
const isRoleMinistry=ministry==='Media'||ministry==='Nursery'||ministry==='Sentry';
const song=(document.getElementById('event-song')&&document.getElementById('event-song').value||'').trim();
const groupName=(document.getElementById('event-group-name')&&document.getElementById('event-group-name').value||'').trim();
if(!date){if(F)F.fieldError('event-date','Please enter a date.');else alert('Please enter a date');return}
if(isMusic){
if(!selectedPeople.length){if(F)F.fieldError('personSearch','Please assign at least one person who will sing.');else alert('Please assign at least one person who will sing.');return}
if(selectedPeople.length>=2&&!groupName){if(F)F.fieldError('event-group-name','Please enter a group name for this assignment.');else alert('Please enter a group name for this assignment.');return}
if(selectedPeople.length>=2){title=groupName+(song?' — '+song:'');}
else{title=selectedPeople.map(p=>p.name).join(', ')+(song?' — '+song:'');}
}else if(ministry==='Media'||ministry==='Nursery'||ministry==='Sentry'){
}else if(!title){if(F)F.fieldError('event-title','Please enter a title.');else alert('Please enter a date and title');return}
const isAdmin=currentProfile.role==='admin';
const leaderOf=currentProfile.leaderOf||[];
if(editingEventId){
var existing=allEvents.find(function(e){return e.id===editingEventId||e.seriesId===editingEventId});
if(!existing||!canEditEvent(existing)){if(F)F.status('eventFormStatus','You cannot edit this event.','error');else alert('You cannot edit this event.');return}
}else if(!isAdmin&&!leaderOf.includes(ministry)){if(F)F.status('eventFormStatus','You can only create events for ministries you lead.','error');else alert('You can only create events for ministries you lead.');return}
if(isSchedule&&ministry!=='Media'&&ministry!=='Nursery'&&ministry!=='Sentry'&&!selectedPeople.length){if(F)F.fieldError('personSearch','Please assign at least one person for this schedule.');else alert('Please assign at least one person for this schedule.');return}
let songMirrorFailed=false;
try{
const eventData={date,title,description:isMusic?'':desc,ministry,time:time||null,createdByUid:auth.currentUser.uid,createdByName:currentProfile.name||currentProfile.email||'Leader',createdAt:firebase.firestore.FieldValue.serverTimestamp()};
if(isSchedule&&selectedPeople.length){
eventData.assignedToUid=selectedPeople[0].uid;
eventData.assignedToName=selectedPeople.length>=2&&groupName?groupName:selectedPeople.map(p=>p.name).join(', ');
eventData.assignedPeople=selectedPeople.map(p=>({uid:p.uid,name:p.name}));
eventData.assignmentStatus='pending';
eventData.songLeadUid=selectedPeople[0].uid;
eventData.songLeadName=selectedPeople[0].name;
eventData.assignedUids=tbcAssignedUids(selectedPeople,[selectedPeople[0].uid]);
if(selectedPeople.length>=2&&groupName)eventData.groupName=groupName;
}
if(isMusic&&groupName)eventData.groupName=groupName;
if(isMusic&&song)eventData.song=song;
var eventRef;
if(editingEventId){
var updates={date:eventData.date,title:eventData.title,description:eventData.description,ministry:eventData.ministry,time:eventData.time||null,updatedAt:firebase.firestore.FieldValue.serverTimestamp(),updatedByUid:auth.currentUser.uid};
if(eventData.assignedToUid)updates.assignedToUid=eventData.assignedToUid;
if(eventData.assignedToName)updates.assignedToName=eventData.assignedToName;
if(eventData.assignedPeople)updates.assignedPeople=eventData.assignedPeople;
if(eventData.groupName)updates.groupName=eventData.groupName;
if(eventData.song)updates.song=eventData.song;
if(eventData.songLeadUid)updates.songLeadUid=eventData.songLeadUid;
if(eventData.songLeadName)updates.songLeadName=eventData.songLeadName;
if(eventData.assignedUids)updates.assignedUids=eventData.assignedUids;
await db.collection('events').doc(editingEventId).update(updates);
eventRef={id:editingEventId};
// fix/series-edit-assignee: keep scheduleRequests in step with a changed assignee list (no-op when unchanged).
if(isSchedule&&!isRoleMinistry&&selectedPeople.length){try{await tbcSyncEditedRequests(editingEventId,ministry,selectedPeople.map(function(p,i){return {uid:p.uid,name:p.name,role:'',songLead:isMusic&&i===0}}),{date:date,title:title,song:song||null,groupName:groupName||null});}catch(e){console.warn('sync edited requests',e)}}
}else{
if(typeof window.tbcApplyRecurrenceFields==='function')window.tbcApplyRecurrenceFields(eventData);
eventRef=await db.collection('events').add(eventData);
}
if(!editingEventId&&isMusic&&groupName&&selectedPeople.length>=2){
try{
  const gid=await saveOrUpdateMusicGroup(groupName,selectedPeople,selectedPeople[0],song||null);
  if(gid){try{await eventRef.update({musicGroupId:gid,groupName:groupName})}catch(e){}}
}catch(ge){console.warn(ge)}
}
if(!editingEventId&&isSchedule&&selectedPeople.length){
for(let pi=0;pi<selectedPeople.length;pi++){
const person=selectedPeople[pi];
const isSongLead=isMusic&&(pi===0);
await db.collection('scheduleRequests').add({eventId:eventRef.id,date,title,ministry,song:song||null,groupName:groupName||null,assignedToUid:person.uid,assignedToName:person.name,isSongLead:!!isSongLead,assignedUids:tbcAssignedUids(selectedPeople,[selectedPeople[0].uid]),createdByUid:auth.currentUser.uid,createdByName:currentProfile.name||currentProfile.email||'Leader',status:'pending',createdAt:firebase.firestore.FieldValue.serverTimestamp()});
if(isMusic&&song&&isSongLead){
const isSelf=auth.currentUser&&person.uid===auth.currentUser.uid;
// Only the owner, the Music group leader (leaderOf) and admins may change another member's songs.
if(isSelf||tbcCanMirrorSongs()){try{await db.collection('users').doc(person.uid).update({songs:firebase.firestore.FieldValue.arrayUnion(song)})}catch(e){console.warn('Could not add song to song lead profile',e);songMirrorFailed=true}}
}
}
}
if(!editingEventId&&typeof window.tbcOnEventCreated==='function'){try{await window.tbcOnEventCreated(eventRef.id);}catch(e){console.warn(e)}}
// Event edits: tell members of the ministry (Worker checks the sender is a leader/admin; best effort).
if(editingEventId&&window.TBCComms&&typeof window.TBCComms.notifyPush==='function'){try{window.TBCComms.notifyPush({kind:'event',eventId:editingEventId,action:'updated'});}catch(e){console.warn(e)}}
var wasEdit=!!editingEventId;
var doneMsg=wasEdit?'Event updated.':(isMusic&&groupName?'Saved group "'+groupName+'" with '+selectedPeople.length+' people.':'Event added!')+(songMirrorFailed?' (The song could not be added to the song lead\'s profile.)':'');
if(F)F.status('eventFormStatus',doneMsg,'success');else alert(doneMsg);
if(typeof cancelEditEvent==='function'){cancelEditEvent();}
else{
document.getElementById('event-date').value='';
if(document.getElementById('event-time'))document.getElementById('event-time').value='';
document.getElementById('event-title').value='';
document.getElementById('event-desc').value='';
if(document.getElementById('event-song'))document.getElementById('event-song').value='';
clearSelectedPeople();
}
await loadEvents();
}catch(err){console.error('addEvent',err);var em=F?F.friendlyError(err,'Could not save the event. Please try again.'):('Error: '+err.message);if(F)F.status('eventFormStatus',em,'error');else alert('Error: '+err.message)}
}
function loadMyRequests(){
if(!auth.currentUser)return;
const uid=auth.currentUser.uid;
db.collection('scheduleRequests').where('assignedToUid','==',uid).where('status','==','pending').onSnapshot(function(snap){
const section=document.getElementById('my-requests-section');
const list=document.getElementById('my-requests-list');
if(snap.empty){section.style.display='none';list.innerHTML='';return}
section.style.display='block';
const items=[];snap.forEach(doc=>items.push({id:doc.id,...doc.data()}));
items.sort((a,b)=>(a.date||'').localeCompare(b.date||''));
list.innerHTML=items.map(function(r){
var isMusic=r.ministry==='Music Ministry';
var isSongLead=!!r.isSongLead||(isMusic&&!r.groupName);
var songBlock='';
if(isMusic&&isSongLead){
songBlock='<label class="form-label" for="req-song-'+escapeHtml(r.id)+'">Song for this assignment *</label><input type="text" id="req-song-'+escapeHtml(r.id)+'" class="form-input" placeholder="Enter the song" value="'+escapeHtml(r.song||'')+'"><p style="font-size:.8rem;color:var(--muted);margin:0 0 8px">You are the song lead. Enter the song when you accept.</p>';
}else if(isMusic&&r.groupName){
songBlock='<p style="font-size:.85rem;color:var(--muted);margin:0 0 8px">The song lead will choose the song. You only need to confirm availability.</p>';
}
return '<div class="req-card"><h4>'+escapeHtml(r.groupName||r.title||'Schedule')+(isSongLead&&r.groupName?' <span style="font-size:.75rem;background:#8845a5;color:var(--on-color);border-radius:6px;padding:2px 8px">Song lead</span>':'')+(r.role?' <span style="font-size:.75rem;background:var(--blue-strong);color:var(--on-color);border-radius:6px;padding:2px 8px">'+escapeHtml(r.role)+'</span>':'')+'</h4><div style="font-size:.85rem;color:var(--muted);margin-bottom:8px">'+escapeHtml(r.ministry||'')+' · '+escapeHtml(r.date||'')+(r.role?' · '+escapeHtml(r.role):'')+'</div>'+songBlock+'<p>Are you available?</p><div class="req-actions"><button type="button" class="btn-available" onclick="respondRequest(\''+escapeJsSq(r.id)+'\',\'available\',\''+escapeJsSq(r.eventId||'')+'\',\''+escapeJsSq(r.ministry||'')+'\','+(isSongLead?'true':'false')+')">Available</button><button type="button" class="btn-unavailable" onclick="respondRequest(\''+escapeJsSq(r.id)+'\',\'unavailable\',\''+escapeJsSq(r.eventId||'')+'\',\''+escapeJsSq(r.ministry||'')+'\',false)">Not available</button></div></div>';
}).join('');
applyRequestCap(list,items.length);
},function(err){console.error(err)});
}
// Older-member usability (Dec 23 2026): a long pending list is capped at 10 cards with a
// "Show all (N)" toggle. Extra cards stay in the DOM (hidden), so a typed song is kept.
var MY_REQUESTS_CAP=10;
function applyRequestCap(list,total){
var cards=list.querySelectorAll('.req-card');
var old=list.querySelector('.req-more');if(old)old.remove();
if(total<=MY_REQUESTS_CAP){cards.forEach(function(c){c.hidden=false});return}
var expanded=list.getAttribute('data-expanded')==='1';
cards.forEach(function(c,i){c.hidden=!expanded&&i>=MY_REQUESTS_CAP});
var btn=document.createElement('button');
btn.type='button';btn.className='req-more';
btn.setAttribute('aria-controls','my-requests-list');
btn.setAttribute('aria-expanded',expanded?'true':'false');
btn.textContent=expanded?'Show fewer':'Show all ('+total+')';
btn.addEventListener('click',function(){
list.setAttribute('data-expanded',expanded?'0':'1');
applyRequestCap(list,total);
var b=list.querySelector('.req-more');if(b)b.focus();
});
list.appendChild(btn);
}
async function respondRequest(requestId,status,eventId,ministry,isSongLead){
try{
var song='';
if(ministry==='Music Ministry'&&status==='available'&&isSongLead){
var songInput=document.getElementById('req-song-'+requestId);
song=(songInput&&songInput.value||'').trim();
if(!song){alert('Please enter the song before accepting.');return}
}
var updates={status:status,respondedAt:firebase.firestore.FieldValue.serverTimestamp()};
if(song)updates.song=song;
await db.collection('scheduleRequests').doc(requestId).update(updates);
// Leader-only event status (Jacob, Dec 21 2026): a reply is stored only on the responder's own
// scheduleRequests doc and never writes assignmentStatus to the event; the group status is computed on read.
// The song lead may still copy the chosen song onto the event ({song, title} only, allowed by rules 94681ab).
if(song&&eventId&&(isSongLead||tbcCanSetEventStatus({ministry:ministry}))){
try{var ed=(await db.collection('events').doc(eventId).get()).data()||{};await db.collection('events').doc(eventId).update({song:song,title:(ed.groupName||ed.assignedToName||'')+' — '+song})}catch(e){console.warn('song not copied to event',e)}
}
if(song&&auth.currentUser){try{await db.collection('users').doc(auth.currentUser.uid).update({songs:firebase.firestore.FieldValue.arrayUnion(song)})}catch(e){}}
alert(status==='available'?'Marked available. Thank you!':'Marked not available.');
}catch(err){alert('Error: '+err.message)}
}
function prevMonth(){currentDate.setMonth(currentDate.getMonth()-1);renderCalendar()}
function nextMonth(){currentDate.setMonth(currentDate.getMonth()+1);renderCalendar()}
requireApprovedUser().then(profile=>{
if(profile){
currentProfile=profile;
renderFilterBar(profile.ministries||[],profile.role==='admin');
setupAddEventForm(profile);
bindPersonSearch();
loadMyRequests();
loadEvents();
}
});

/* ---------- group assignment status: roll-up computed on read from scheduleRequests ----------
 * Members' replies live only on their own scheduleRequests docs. Leaders/admins can read an event's
 * requests (rules: isAnyLeader), so they see a roll-up; everyone else sees the stored assignmentStatus,
 * which only leaders/admins write. */
var tbcStatusReqs={};      // eventId -> [requests]
var tbcStatusLoaded=false;
function tbcRollupStatus(ev){
  var eid=ev.seriesId||ev.id;
  var list=(tbcStatusReqs[eid]||[]).filter(function(r){
    if(!ev.isRecurring)return true;
    var d=r.occurrenceDate||r.date;
    return !d||d===(ev.occurrenceDate||ev.date)||(!r.seriesId&&d===ev.date&&(ev.occurrenceDate||ev.date)===ev.date);
  });
  if(!list.length)return null;
  var declined=0,pending=0,accepted=0;
  list.forEach(function(r){ if(r.status==='unavailable')declined++; else if(r.status==='available')accepted++; else pending++; });
  var label;
  if(declined)label='declined by '+declined+' of '+list.length;
  else if(pending)label=accepted?accepted+' of '+list.length+' accepted, '+pending+' pending':'pending ('+list.length+')';
  else label='all accepted ('+list.length+')';
  return {label:label,declined:declined,pending:pending,accepted:accepted,total:list.length,songs:list.filter(function(r){return r.isSongLead&&r.song}).map(function(r){return r.song})};
}
async function tbcLoadStatusRequests(){
  if(!tbcIsAnyLeader()){tbcStatusLoaded=false;return}
  try{
    // Rules (94681ab): admins may list all requests; leaders only requests whose ministry is in their leaderOf.
    var snaps=[];
    if(currentProfile.role==='admin'){ snaps.push(await db.collection('scheduleRequests').get()); }
    else {
      var leads=(currentProfile.leaderOf||[]).filter(function(m,i,a){return m&&a.indexOf(m)===i;});
      for(var li=0;li<leads.length;li++){
        try{ snaps.push(await db.collection('scheduleRequests').where('ministry','==',leads[li]).get()); }
        catch(e){ console.warn('assignment status roll-up unavailable for',leads[li],e&&e.code); }
      }
    }
    var map={};
    snaps.forEach(function(snap){ snap.forEach(function(doc){var d=doc.data()||{}; if(!d.eventId)return; (map[d.eventId]=map[d.eventId]||[]).push(d);}); });
    tbcStatusReqs=map;tbcStatusLoaded=true;
  }catch(e){console.warn('assignment status roll-up unavailable',e&&e.code);tbcStatusLoaded=false}
}
async function tbcSetEventStatus(eventId,value){
  var ev=(typeof allEvents!=='undefined'?allEvents:[]).find(function(e){return e.id===eventId||e.seriesId===eventId});
  if(!ev||!tbcCanSetEventStatus(ev)){alert('Only leaders of this ministry or admins can change the assignment status.');return}
  try{
    await db.collection('events').doc(ev.seriesId||ev.id).update({assignmentStatus:value,updatedAt:firebase.firestore.FieldValue.serverTimestamp(),updatedByUid:auth.currentUser.uid});
    if(typeof closeDayModal==='function')closeDayModal();
    await loadEvents();
  }catch(e){alert('Could not update status: '+(e.message||e))}
}
function tbcDecorateStatus(){
  if(typeof showDayEvents!=='function'||showDayEvents._tbcStatus)return;
  var orig=window.showDayEvents;
  window.showDayEvents=function(dateStr,events){
    orig.apply(this,arguments);
    try{
      var box=document.getElementById('day-modal-events'); if(!box)return;
      var kids=[].slice.call(box.children).filter(function(k){return k.classList.contains('day-event')});
      (events||[]).forEach(function(ev,i){
        var card=kids[i]; if(!card||card.querySelector('.tbc-status'))return;
        var hasAssignment=!!(ev.assignmentStatus||ev.assignedToUid||(ev.assignedPeople&&ev.assignedPeople.length));
        if(!hasAssignment)return;
        var roll=tbcStatusLoaded?tbcRollupStatus(ev):null;
        var wrap=document.createElement('div');
        wrap.className='tbc-status';
        wrap.style.cssText='margin-top:6px;font-size:.85rem';
        var text=roll?roll.label:(ev.assignmentStatus||'pending');
        wrap.textContent='Status: '+text+(roll?' (from replies)':'');
        // replace the plain stored-status line rendered by the base day modal, if present
        [].slice.call(card.querySelectorAll('div')).forEach(function(d){ if(d!==wrap&&/^Status: /.test(d.textContent||'')&&d.children.length===0)d.style.display='none'; });
        if(tbcCanSetEventStatus(ev)){
          var sel=document.createElement('select');
          sel.className='tbc-status-select';
          sel.setAttribute('aria-label','Set assignment status');
          sel.style.cssText='margin-left:8px;padding:3px 6px;border-radius:8px';
          [['','Set status…'],['pending','Pending'],['available','Available'],['unavailable','Not available']].forEach(function(o){
            var op=document.createElement('option');op.value=o[0];op.textContent=o[1];sel.appendChild(op);
          });
          sel.addEventListener('change',function(){ if(sel.value)tbcSetEventStatus(ev.seriesId||ev.id,sel.value); });
          wrap.appendChild(sel);
        }
        var tag=card.querySelector('.ministry-tag');
        if(tag)card.insertBefore(wrap,tag); else card.appendChild(wrap);
      });
    }catch(e){console.warn(e)}
  };
  var flags=orig; window.showDayEvents._tbcStatus=true;
  for(var k in orig){ if(/Patched$|Decorated$/.test(k)) window.showDayEvents[k]=orig[k]; }
}
(function tbcInstallStatus(){
  function hookLoad(){
    if(typeof loadEvents!=='function'||loadEvents._tbcStatus)return;
    var origLoad=window.loadEvents;
    window.loadEvents=async function(){
      var r=await origLoad.apply(this,arguments);
      await tbcLoadStatusRequests();
      return r;
    };
    window.loadEvents._tbcStatus=true;
    for(var k in origLoad){ if(/Patched$/.test(k)) window.loadEvents[k]=origLoad[k]; }
  }
  function install(){ hookLoad(); tbcDecorateStatus(); }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install); else install();
  // role modules and recurrence-ui wrap these on timers; re-check so our wrapper stays outermost
  var n=0,iv=setInterval(function(){ install(); if(++n>20)clearInterval(iv); },250);
})();

// ---- fix/series-edit-assignee ----
// Reload an edited event's existing assignees (and role slots) into the edit form.
var tbcEditPrefillSeq=0;
function tbcPrefillEditAssignees(ev){
if(!ev)return;
var seq=++tbcEditPrefillSeq;
var ministry=ev.ministry||'';
if(SCHEDULE_MINISTRIES.indexOf(ministry)===-1)return;
var seriesId=ev.seriesId||ev.id;
var isRole=ministry==='Media'||ministry==='Nursery'||ministry==='Sentry';
function apply(reqs){
if(seq!==tbcEditPrefillSeq||!editingEventId)return; // edit was cancelled or replaced meanwhile
var people=[];
function add(uid,name,role,songLead){if(!uid)return;var ex=people.find(function(p){return p.uid===uid&&(p.role||'')===(role||'')});if(ex){if(songLead)ex.songLead=true;return}people.push({uid:uid,name:name||uid,role:role||'',songLead:!!songLead});}
// Prefer this occurrence's requests (they reflect per-date responses), then the series originals, then event fields.
var forOcc=(reqs||[]).filter(function(r){return ev.isRecurring&&ev.occurrenceDate&&typeof window.TBCRequestForOccurrence==='function'?window.TBCRequestForOccurrence(r,ev.occurrenceDate,ev.date):true});
var use=forOcc.length?forOcc:(reqs||[]).filter(function(r){return !r.seriesId&&!r.occurrenceDate});
use.forEach(function(r){add(r.assignedToUid,r.assignedToName,r.role,r.isSongLead)});
if(!people.length&&Array.isArray(ev.assignedPeople))ev.assignedPeople.forEach(function(p){if(p)add(p.uid,p.name,p.role,ev.songLeadUid&&p.uid===ev.songLeadUid)});
var roleMap=ev.mediaRoles||ev.nurseryRoles||ev.sentryRoles;
if(!people.length&&roleMap)Object.keys(roleMap).forEach(function(role){var p=roleMap[role];if(p)add(p.uid,p.name,role,false)});
if(!people.length&&ev.assignedToUid)add(ev.assignedToUid,ev.assignedToName,'',true);
if(isRole){
if(typeof window.tbcPrefillRoleAssignments==='function')window.tbcPrefillRoleAssignments(ministry,people);
return;
}
if(!people.length)return;
var leadIdx=people.findIndex(function(p){return p.songLead});
if(ministry==='Music Ministry'&&leadIdx<0&&ev.songLeadUid)leadIdx=people.findIndex(function(p){return p.uid===ev.songLeadUid});
if(leadIdx>0){var lead=people.splice(leadIdx,1)[0];people.unshift(lead);}
selectedPeople=people.map(function(p){var d=(directory||[]).find(function(x){return x.uid===p.uid});return d?d:{uid:p.uid,name:p.name,songs:[]}});
if(typeof renderSelectedPeople==='function')renderSelectedPeople();
if(selectedPeople.length>=2&&ev.groupName){var gn=document.getElementById('event-group-name');if(gn)gn.value=ev.groupName;}
if(ministry==='Music Ministry'&&ev.song){var se=document.getElementById('event-song');if(se&&!se.value)se.value=ev.song;}
}
apply([]); // immediate fill from event fields
var m=ministry;
db.collection('scheduleRequests').where('eventId','==',seriesId).where('ministry','==',m).get().then(function(snap){
var reqs=[];snap.forEach(function(d){reqs.push(Object.assign({id:d.id},d.data()||{}))});
if(reqs.length)apply(reqs);
}).catch(function(e){console.warn('prefill assignees',e)});
}
// Bring an edited event's scheduleRequests in line with the assignees chosen in the edit form.
// Unchanged assignees: nothing is written. Removed assignees: their requests (original + series copies) are deleted.
// Added assignees: one request per occurrence date that already has requests, using the #73 deterministic copy ids
// so re-saving cannot duplicate them. Existing requests keep their status/response.
window.tbcSyncEditedRequests = tbcSyncEditedRequests;
async function tbcSyncEditedRequests(eventId,ministry,desired,meta){
var snap=await db.collection('scheduleRequests').where('eventId','==',eventId).where('ministry','==',ministry||'').get();
var docs=[];snap.forEach(function(d){docs.push({id:d.id,ref:d.ref,data:d.data()||{}})});
if(!docs.length||!desired.length)return;
function key(uid,role){return (uid||'')+'|'+(role||'')}
var want={};desired.forEach(function(p){want[key(p.uid,p.role)]=p});
var batch=db.batch(),ops=0;
var groups={};
docs.forEach(function(d){
var r=d.data;
var occ=r.occurrenceDate||r.date||meta.date;
var g=groups[occ]=groups[occ]||{kept:[],all:[]};
g.all.push(d);
if(!want[key(r.assignedToUid,r.role)]){batch.delete(d.ref);ops++;return}
g.kept.push(d);
});
var leadUid=(desired.find(function(p){return p.songLead})||desired[0]).uid;
var allUids=tbcAssignedUids(desired.map(function(p){return {uid:p.uid}}),[leadUid]);
Object.keys(groups).forEach(function(occ){
var list=groups[occ].kept;
var have={};list.forEach(function(d){have[key(d.data.assignedToUid,d.data.role)]=true});
var sample=list[0]||groups[occ].all[0];
var isCopy=!!(sample.data.seriesId||sample.data.occurrenceDate);
desired.forEach(function(p){
var k=key(p.uid,p.role);if(have[k])return;have[k]=true;
var data={eventId:eventId,date:sample.data.date||occ,title:meta.title||sample.data.title||'',ministry:ministry,song:meta.song||null,groupName:meta.groupName||null,assignedToUid:p.uid,assignedToName:p.name,isSongLead:ministry==='Music Ministry'&&!!p.songLead,assignedUids:allUids,createdByUid:auth.currentUser.uid,createdByName:(currentProfile&&(currentProfile.name||currentProfile.email))||'Leader',status:'pending',createdAt:firebase.firestore.FieldValue.serverTimestamp()};
if(p.role)data.role=p.role;
var ref;
if(isCopy){data.seriesId=eventId;data.occurrenceDate=occ;ref=db.collection('scheduleRequests').doc(('sr_'+eventId+'_'+p.uid+(p.role?'_'+p.role:'')+'_'+occ).replace(/[^A-Za-z0-9_-]/g,'_'));}
else ref=db.collection('scheduleRequests').doc(('sr_'+eventId+'_'+p.uid+(p.role?'_'+p.role:'')+'_'+occ).replace(/[^A-Za-z0-9_-]/g,'_')); // deterministic id
batch.set(ref,data);ops++;
});
});
if(ops)await batch.commit();
}

// ---- fix/role-ministry-edit-dupes ----
// Save an edit of a Media/Nursery/Sentry event from that ministry's own save handler.
// Returns true when the save was an edit and has been handled (the caller must not create a new event).
// Single-occurrence edits of a series behave like the main path (saveInstanceEdit: date/time/title only).
async function tbcSaveRoleMinistryEdit(ministry,list,fields){
if(typeof editingEventId==='undefined'||!editingEventId)return false;
var ctx=(typeof window.tbcGetEditContext==='function')?window.tbcGetEditContext():{scope:'series'};
var editId=editingEventId;
if(ctx.scope==='instance'&&ctx.seriesId&&typeof window.tbcSaveInstanceEdit==='function'){
await window.tbcSaveInstanceEdit(ctx.seriesId,ctx.occurrence);
if(typeof cancelEditEvent==='function')cancelEditEvent();
if(typeof closeDayModal==='function')closeDayModal();
if(typeof loadEvents==='function')await loadEvents();
alert('Occurrence updated.');
return true;
}
var existing=(typeof allEvents!=='undefined'?allEvents:[]).find(function(e){return e.id===editId||e.seriesId===editId});
if(existing&&typeof canEditEvent==='function'&&!canEditEvent(existing)){alert('You cannot edit this event.');return true;}
var rolesKey=ministry==='Media'?'mediaRoles':(ministry==='Nursery'?'nurseryRoles':'sentryRoles');
var roles={};list.forEach(function(p){roles[p.role]={uid:p.uid,name:p.name}});
var uids=list.map(function(p){return p.uid}).filter(function(u,i,a){return u&&a.indexOf(u)===i});
var updates={date:fields.date,title:fields.title,description:fields.description||'',ministry:ministry,updatedAt:firebase.firestore.FieldValue.serverTimestamp(),updatedByUid:auth.currentUser.uid,
assignedToUid:list[0].uid,assignedToName:list.map(function(p){return p.role+': '+p.name}).join(', '),
assignedPeople:list.map(function(p){return {uid:p.uid,name:p.name,role:p.role}}),assignedUids:uids};
updates[rolesKey]=roles;
await db.collection('events').doc(editId).update(updates);
try{await tbcSyncEditedRequests(editId,ministry,list.map(function(p){return {uid:p.uid,name:p.name,role:p.role}}),{date:fields.date,title:fields.title,song:null,groupName:null});}catch(e){console.warn('sync edited requests',e)}
if(window.TBCComms&&typeof window.TBCComms.notifyPush==='function'){try{window.TBCComms.notifyPush({kind:'event',eventId:editId,action:'updated'});}catch(e){console.warn(e)}}
if(typeof cancelEditEvent==='function')cancelEditEvent();
if(typeof loadEvents==='function')await loadEvents();
return true;
}
window.tbcSaveRoleMinistryEdit=tbcSaveRoleMinistryEdit;

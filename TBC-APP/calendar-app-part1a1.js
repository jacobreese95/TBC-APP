function formatEventTime(t){if(!t)return '';var p=String(t).split(':');var h=parseInt(p[0],10);var m=p[1]||'00';if(isNaN(h))return t;var ap=h>=12?'PM':'AM';var h12=h%12;if(h12===0)h12=12;return h12+':'+m+' '+ap;}
let currentDate=new Date();
let allEvents=[];
let selectedFilters=new Set(['Whole Church']);
let currentProfile=null;
const ministryColors={'Whole Church':'#7bafdd','Music Ministry':'#8845a5','Sentry':'#e67e22','Nursery':'#27ae60','Media':'#4cb8b9'};
const allMinistries=['Whole Church','Music Ministry','Sentry','Nursery','Media'];
const SCHEDULE_MINISTRIES=['Music Ministry','Sentry','Nursery','Media'];
let directory=[];
let selectedPeople=[];
let savedGroups=[];
let selectedGroupId=null;
let editingEventId=null;

function canEditEvent(ev){
  if(!currentProfile||!ev)return false;
  if(currentProfile.role==='admin')return true;
  var leaderOf=currentProfile.leaderOf||[];
  // Leadership is per group (Jacob, Dec 21 2026): only leaders of this event's ministry (or admins).
  if(ev.ministry&&leaderOf.indexOf(ev.ministry)!==-1)return true;
  return false;
}
function startEditEvent(eventId){
  var ev=allEvents.find(function(e){return e.id===eventId});
  if(!ev||!canEditEvent(ev)){alert('You cannot edit this event.');return}
  editingEventId=eventId;
  closeDayModal();
  var section=document.getElementById('add-event-section');
  if(section)section.style.display='block';
  document.getElementById('event-date').value=ev.date||'';
  var timeEl=document.getElementById('event-time');
  if(timeEl)timeEl.value=ev.time||'';
  var titleEl=document.getElementById('event-title');
  if(titleEl)titleEl.value=ev.title||'';
  var descEl=document.getElementById('event-desc');
  if(descEl)descEl.value=ev.description||'';
  var minEl=document.getElementById('event-ministry');
  if(minEl){
    if(ev.ministry&&![].slice.call(minEl.options).some(function(o){return o.value===ev.ministry})){
      var opt=document.createElement('option');opt.value=ev.ministry;opt.textContent=ev.ministry;minEl.appendChild(opt);
    }
    minEl.value=ev.ministry||'Whole Church';
  }
  if(typeof onMinistryChange==='function')onMinistryChange();
  var btn=document.getElementById('saveEventBtn');
  if(btn)btn.textContent='Save Changes';
  var cancel=document.getElementById('cancelEditBtn');
  if(cancel)cancel.style.display='block';
  var heading=document.querySelector('#add-event-section h3');
  if(heading)heading.textContent='Edit Event';
  if(section)section.scrollIntoView({behavior:'smooth',block:'start'});
  // fix/series-edit-assignee: reload the existing assignee(s) / role slots into the edit form.
  if(typeof tbcPrefillEditAssignees==='function'){try{tbcPrefillEditAssignees(ev);}catch(e){console.warn('prefill assignees',e)}}
}
function cancelEditEvent(){
  editingEventId=null;
  document.getElementById('event-date').value='';
  if(document.getElementById('event-time'))document.getElementById('event-time').value='';
  document.getElementById('event-title').value='';
  document.getElementById('event-desc').value='';
  if(document.getElementById('event-song'))document.getElementById('event-song').value='';
  if(typeof clearSelectedPeople==='function')clearSelectedPeople();
  var btn=document.getElementById('saveEventBtn');
  if(btn)btn.textContent='Add Event';
  var cancel=document.getElementById('cancelEditBtn');
  if(cancel)cancel.style.display='none';
  var heading=document.querySelector('#add-event-section h3');
  if(heading)heading.textContent='Add Event';
  if(typeof onMinistryChange==='function')onMinistryChange();
}
async function deleteEvent(eventId){
  var ev=allEvents.find(function(e){return e.id===eventId});
  if(!ev||!canEditEvent(ev)){alert('You cannot delete this event.');return}
  if(!confirm('Delete this event?'))return;
  try{
    await db.collection('events').doc(eventId).delete();
    try{
      // Rules (94681ab): leaders may list requests only for ministries they lead, so constrain by ministry.
      var rs=await db.collection('scheduleRequests').where('eventId','==',eventId).where('ministry','==',ev.ministry||'').get();
      var batch=db.batch();
      rs.forEach(function(doc){batch.delete(doc.ref)});
      await batch.commit();
    }catch(e){console.warn(e)}
    closeDayModal();
    await loadEvents();
    alert('Event deleted.');
  }catch(err){alert('Error deleting: '+(err.message||err))}
}

function getMinistryColor(m){return ministryColors[m]||'#4cb8b9'}
function toggleDrawer(){document.getElementById('drawer').classList.toggle('open');document.getElementById('overlay').classList.toggle('open')}
function closeDayModal(){document.getElementById('day-modal').classList.remove('open');if(window.tbcDayModalClosed)window.tbcDayModalClosed()}
function escapeHtml(str){return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')}
function escapeJsSq(str) {
  return escapeHtml(String(str == null ? '' : str).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
}
const ministryIcons={'Whole Church':'⛪','Music Ministry':'🎵','Sentry':'🛡️','Nursery':'👶','Media':'🎥'};
function renderFilterBar(userMinistries,isAdmin){
const container=document.getElementById('filter-bar');
container.innerHTML='';
allMinistries.forEach(ministry=>{
if(ministry!=='Whole Church'&&!(isAdmin||userMinistries.includes(ministry)))return;
const btn=document.createElement('button');
btn.type='button';
btn.className='option-tile'+(selectedFilters.has(ministry)?' active':'');
// ux/calendar-controls-a11y: tell screen readers whether this ministry filter is on.
btn.setAttribute('aria-pressed',selectedFilters.has(ministry)?'true':'false');
btn.setAttribute('data-ministry',ministry);
btn.innerHTML='<span class="tile-icon" aria-hidden="true">'+(ministryIcons[ministry]||'📅')+'</span><span class="tile-label">'+ministry+'</span>';
btn.onclick=()=>{if(selectedFilters.has(ministry))selectedFilters.delete(ministry);else selectedFilters.add(ministry);if(selectedFilters.size===0)selectedFilters.add('Whole Church');const hadFocus=document.activeElement===btn;renderFilterBar(userMinistries,isAdmin);renderCalendar();
// The filter bar is rebuilt on every toggle, which dropped keyboard focus to <body>. Put it back on the same filter.
if(hadFocus){const again=[].slice.call(container.querySelectorAll('.option-tile')).find(function(b){return b.getAttribute('data-ministry')===ministry;});if(again)again.focus({preventScroll:true});}};

container.appendChild(btn);
});
}
function renderCalendar(){
const grid=document.getElementById('calendar-grid');
const year=currentDate.getFullYear();
const month=currentDate.getMonth();
document.getElementById('cal-month').textContent=currentDate.toLocaleString('default',{month:'long'});
document.getElementById('cal-year').textContent=String(year);
grid.innerHTML='';
['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach(d=>{const h=document.createElement('div');h.className='day-header';h.textContent=d;grid.appendChild(h)});
const firstDay=new Date(year,month,1).getDay();
const daysInMonth=new Date(year,month+1,0).getDate();
const prevDays=new Date(year,month,0).getDate();
const now=new Date();
const isCurrentMonth=now.getFullYear()===year&&now.getMonth()===month;
const todayDay=now.getDate();
for(let i=0;i<firstDay;i++){const cell=document.createElement('div');cell.className='day-cell other-month';cell.innerHTML='<div class="day-number">'+(prevDays-firstDay+1+i)+'</div>';grid.appendChild(cell)}
for(let day=1;day<=daysInMonth;day++){
const cell=document.createElement('div');
cell.className='day-cell'+(isCurrentMonth&&day===todayDay?' today':'');
const dateStr=year+'-'+String(month+1).padStart(2,'0')+'-'+String(day).padStart(2,'0');
cell.innerHTML='<div class="day-number">'+day+'</div>';
const dayEvents=allEvents.filter(ev=>ev.date===dateStr&&selectedFilters.has(ev.ministry));
const maxShow=2;
dayEvents.slice(0,maxShow).forEach(ev=>{
const evEl=document.createElement('div');
evEl.className='event';
evEl.style.background=getMinistryColor(ev.ministry);
if(ev.ministry==='Music Ministry'){
var nm=ev.groupName||((ev.assignedPeople&&ev.assignedPeople.length)?ev.assignedPeople.map(function(p){return p.name}).join(', '):(ev.assignedToName||''));
var sg=ev.song||'';
if(!nm||!sg){var t=ev.title||'';var parts=t.split(' — ');if(!nm)nm=parts[0]||t;if(!sg&&parts.length>1)sg=parts.slice(1).join(' — ');}
evEl.innerHTML='<span class="ev-name">'+escapeHtml(nm)+'</span>'+(sg?'<span class="ev-song">'+escapeHtml(sg)+'</span>':'');
}else{evEl.textContent=(ev.time?formatEventTime(ev.time)+' · ':'')+(ev.title||'');}
cell.appendChild(evEl);
});
if(dayEvents.length>maxShow){const more=document.createElement('div');more.className='event-more';more.textContent='+'+(dayEvents.length-maxShow)+' more';cell.appendChild(more)}
cell.onclick=()=>showDayEvents(dateStr,dayEvents);
// ux/day-modal-a11y: day cells can be reached with Tab and opened with Enter or Space.
cell.tabIndex=0;
cell.setAttribute('role','button');
cell.setAttribute('aria-haspopup','dialog');
cell.setAttribute('data-date',dateStr);
cell.setAttribute('aria-label',new Date(year,month,day).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})+(dayEvents.length?', '+dayEvents.length+(dayEvents.length===1?' event':' events'):', no events'));
cell.onkeydown=(e)=>{if(e.key==='Enter'||e.key===' '||e.key==='Spacebar'){e.preventDefault();showDayEvents(dateStr,dayEvents);}};
grid.appendChild(cell);
}
}
function showDayEvents(dateStr,events){
const modal=document.getElementById('day-modal');
const titleEl=document.getElementById('day-modal-title');
const eventsEl=document.getElementById('day-modal-events');
const parts=dateStr.split('-');
const d=new Date(parseInt(parts[0]),parseInt(parts[1])-1,parseInt(parts[2]));
titleEl.textContent=d.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
eventsEl.innerHTML='';
if(!events||!events.length){eventsEl.innerHTML='<p style="color:var(--muted)">No events on this day.</p>'}
else{events.forEach(ev=>{
const div=document.createElement('div');
div.className='day-event';
const color=getMinistryColor(ev.ministry);
let extra='';
if(ev.ministry==='Music Ministry'){
var nm=escapeHtml(ev.groupName||'')||((ev.assignedPeople&&ev.assignedPeople.length)?ev.assignedPeople.map(function(p){return escapeHtml(p.name)}).join(', '):escapeHtml(ev.assignedToName||''));
var sg=escapeHtml(ev.song||'');
if(!nm||!sg){var t=ev.title||'';var p2=t.split(' — ');if(!nm)nm=escapeHtml(p2[0]||t);if(!sg&&p2.length>1)sg=escapeHtml(p2.slice(1).join(' — '));}
if(ev.groupName&&ev.assignedPeople&&ev.assignedPeople.length)extra+='<div style="margin-top:6px;font-size:.85rem">Members: '+ev.assignedPeople.map(function(p){return escapeHtml(p.name)}).join(', ')+'</div>';
if(ev.songLeadName)extra+='<div style="margin-top:4px;font-size:.85rem">Song lead: '+escapeHtml(ev.songLeadName)+'</div>';
if(ev.assignmentStatus)extra+='<div style="margin-top:6px;font-size:.85rem">Status: '+escapeHtml(ev.assignmentStatus)+'</div>';
div.innerHTML='<strong style="display:block">'+nm+'</strong>'+(sg?'<div style="margin-top:4px">'+sg+'</div>':'')+extra+'<div class="ministry-tag" style="background:'+color+'">'+(ev.ministry||'')+'</div>';
}else{
if(ev.assignedToName)extra+='<div style="margin-top:6px;font-size:.85rem">Assigned: '+escapeHtml(ev.assignedToName)+'</div>';
div.innerHTML='<strong>'+escapeHtml(ev.title||'')+'</strong>'+(ev.time?'<div style="margin-top:4px;color:var(--muted);font-size:.9rem">'+escapeHtml(formatEventTime(ev.time))+'</div>':'')+(ev.description?'<div style="margin-top:6px;color:var(--muted)">'+escapeHtml(ev.description)+'</div>':'')+extra+'<div class="ministry-tag" style="background:'+color+'">'+(ev.ministry||'')+'</div>';
}
if(canEditEvent(ev)){
  var actions=document.createElement('div');
  actions.style.cssText='display:flex;gap:8px;margin-top:10px';
  actions.innerHTML='<button type="button" class="btn-secondary" style="flex:1;padding:8px;font-weight:700;cursor:pointer" onclick="startEditEvent(\''+escapeJsSq(ev.id)+'\')">Edit</button><button type="button" class="btn-danger" style="flex:1;padding:8px;font-weight:700;cursor:pointer" onclick="deleteEvent(\''+escapeJsSq(ev.id)+'\')">Delete</button>';
  div.appendChild(actions);
}
eventsEl.appendChild(div);
})}
modal.classList.add('open');
if(window.tbcDayModalOpened)window.tbcDayModalOpened(dateStr);
}
async function loadEvents(){
var statusEl=document.getElementById('calendar-status');
if(statusEl&&window.TBCListState)TBCListState.loading(statusEl,'Loading events…');
try{const snapshot=await db.collection('events').get();allEvents=[];snapshot.forEach(doc=>allEvents.push({id:doc.id,...doc.data()}));
if(statusEl&&window.TBCListState){if(!allEvents.length)TBCListState.empty(statusEl,'No events yet.');else TBCListState.clear(statusEl);}
renderCalendar()}
catch(err){console.error(err);
if(statusEl&&window.TBCListState)TBCListState.error(statusEl,'Could not load events right now. Check your connection and try again.',loadEvents);
renderCalendar()}
}


// ux/day-modal-a11y: the day modal behaves like a dialog for keyboard and screen-reader users.
// Attributes are set here (not in calendar.html) so the precached page and sw version stay unchanged.
(function(){
  var modal=document.getElementById('day-modal');
  if(!modal)return;
  var content=modal.querySelector('.day-modal-content');
  if(!content)return;
  content.setAttribute('role','dialog');
  content.setAttribute('aria-modal','true');
  content.setAttribute('aria-labelledby','day-modal-title');
  content.setAttribute('tabindex','-1');
  var lastDate=null;
  function isOpen(){return modal.classList.contains('open');}
  function scopeOpen(){return !!document.querySelector('[aria-labelledby="recur-scope-title"]');}
  function focusables(){
    return [].slice.call(content.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')).filter(function(el){return !el.disabled&&el.offsetParent!==null;});
  }
  window.tbcDayModalOpened=function(dateStr){
    lastDate=dateStr;
    var f=focusables();
    var closeBtn=f.length?f[f.length-1]:content;
    try{closeBtn.focus({preventScroll:true});}catch(e){closeBtn.focus();}
  };
  window.tbcDayModalClosed=function(){
    if(!lastDate)return;
    var cell=document.querySelector('.day-cell[data-date="'+lastDate+'"]');
    if(cell){try{cell.focus({preventScroll:true});}catch(e){cell.focus();}}
  };
  document.addEventListener('keydown',function(e){
    if(!isOpen()||scopeOpen())return;
    if(e.key==='Escape'){e.preventDefault();closeDayModal();return;}
    if(e.key!=='Tab')return;
    var f=focusables();
    if(!f.length){e.preventDefault();content.focus();return;}
    var first=f[0],last=f[f.length-1],a=document.activeElement;
    if(!content.contains(a)){e.preventDefault();(e.shiftKey?last:first).focus();}
    else if(e.shiftKey&&(a===first||a===content)){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&a===last){e.preventDefault();first.focus();}
  });
})();

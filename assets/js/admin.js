import {originalProgress,progressSettings,periodText,compareProgress,withoutOriginalCopies} from './progress.js?v=1acab9aae936';
import {originalCertificates,originalSettings,formatCertificateDate} from './certificates.js';
import {sanitizeNewsHtml,legacyNewsHtml} from './news-body.js?v=2fdadfaca90e';
import {node,safeImage} from './ui.js';
import {ADMIN_UID} from './firebase-config.js';
import {db,auth,storage,collection,getDocs,getDoc,doc,setDoc,addDoc,deleteDoc,Timestamp,onAuthStateChanged,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence,sendPasswordResetEmail,createAuthUser,ref,uploadBytes,getDownloadURL,deleteObject} from './firebase.js';

const status=document.getElementById('admin-status'),form=document.getElementById('editor-form'),editorDialog=document.getElementById('editor-dialog');
const dashboardEl=document.getElementById('dashboard'),toast=document.getElementById('toast');
const search=document.getElementById('search'),filter=document.getElementById('filter');
const PAGE=20;
let tab='news',editing=null,records=[],busy=false,epoch=0,dirty=false,visible=PAGE,toastTimer;
/** 로그인한 관리자: {uid,email,role:'master'|'general'} */
let me=null;
const isMaster=()=>me?.role==='master';
const titles={news:'주민상생 뉴스',certificates:'인증서',progress:'추진경과',admins:'관리자 관리'};
const newLabels={news:'새로 작성',certificates:'인증서 추가',progress:'항목 추가',admins:'관리자 추가'};
const roleNames={master:'마스터',general:'일반'};

/* ---------- 알림 ---------- */
function showToast(text,error){
  clearTimeout(toastTimer);
  // 모달이 열려 있으면 모달 안에 띄워야 가려지지 않는다.
  ([...document.querySelectorAll('dialog[open]')].pop()||document.body).append(toast);
  document.getElementById('toast-text').textContent=text;toast.classList.toggle('is-error',error);toast.hidden=false;
  toastTimer=setTimeout(()=>{toast.hidden=true;},error?10000:4000);
}
document.getElementById('toast-close').addEventListener('click',()=>{toast.hidden=true;});
for(const d of document.querySelectorAll('dialog'))d.addEventListener('close',()=>{if(d.contains(toast))document.body.append(toast);});
function message(text,error=false){status.textContent=text;status.className=error?'error':'';if(!dashboardEl.hidden)showToast(text,error);}
function askConfirm(title,body,ok,danger=false,cancel='취소'){const d=document.getElementById('confirm-dialog'),okButton=document.getElementById('confirm-ok');document.getElementById('confirm-cancel').textContent=cancel;document.getElementById('confirm-title').textContent=title;document.getElementById('confirm-body').textContent=body;okButton.textContent=ok;okButton.className='btn '+(danger?'btn-danger':'btn-primary');return new Promise(resolve=>{d.addEventListener('close',()=>resolve(d.returnValue==='ok'),{once:true});d.returnValue='cancel';d.showModal();document.getElementById('confirm-cancel').focus();});}
async function discardOk(){return !dirty||await askConfirm('저장하지 않은 변경사항','작성을 그만두면 저장하지 않은 내용이 사라집니다.','그만 작성하기',true,'계속 작성하기');}
const authErrors={
  'auth/invalid-credential':'이메일 또는 비밀번호를 확인해 주세요.',
  'auth/too-many-requests':'시도 횟수가 많아 잠시 차단되었습니다. 잠시 후 다시 시도해 주세요.',
  'auth/email-already-in-use':'이미 가입된 이메일입니다. 이전에 삭제한 관리자라면 Firebase 콘솔(Authentication)에서 계정을 삭제한 뒤 다시 추가해 주세요.',
  'auth/invalid-email':'이메일 형식을 확인해 주세요.',
  'auth/weak-password':'비밀번호는 6자 이상으로 입력해 주세요.',
  'auth/user-not-found':'가입되지 않은 이메일입니다.',
  'permission-denied':'이 작업을 할 권한이 없습니다.'
};
function failure(e){console.error(e);message(authErrors[e.code]||(e.code?'작업을 완료하지 못했습니다. 권한과 연결 상태를 확인해 주세요.':e.message),true);}

/* ---------- 로그인 ---------- */
document.getElementById('login-form').addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{await setPersistence(auth,browserSessionPersistence);await signInWithEmailAndPassword(auth,e.target.email.value,e.target.password.value);e.target.password.value='';}catch(err){failure(err);}finally{button.disabled=false;}});
document.getElementById('logout').addEventListener('click',()=>signOut(auth).catch(failure));
/* ---------- 30분 미활동 자동 로그아웃 ---------- */
const IDLE_LIMIT=30*60*1000;
let lastActive=Date.now(),logoutNotice='';
const markActive=()=>{lastActive=Date.now();};
for(const type of ['pointerdown','keydown','wheel','touchstart','input'])document.addEventListener(type,markActive,{capture:true,passive:true});
document.addEventListener('mousemove',()=>{if(Date.now()-lastActive>10000)markActive();},{passive:true});
// 타이머 1개 대신 주기적으로 경과 시간을 확인해 절전·백그라운드 탭에서도 정확히 판단한다.
function checkIdle(){if(!me||Date.now()-lastActive<IDLE_LIMIT)return;logoutNotice='30분 동안 활동이 없어 자동으로 로그아웃되었습니다.';signOut(auth).catch(failure);}
setInterval(checkIdle,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkIdle();});
/** admins/{uid} 문서로 권한을 확인한다. 최초 마스터 UID는 문서가 없으면 만들어 둔다. */
async function resolveRole(user){
  let snap=null;
  try{snap=await getDoc(doc(db,'admins',user.uid));}catch(e){if(user.uid!==ADMIN_UID)throw e;}
  if(snap?.exists())return snap.data().role==='master'?'master':'general';
  if(user.uid!==ADMIN_UID)return null;
  await setDoc(doc(db,'admins',user.uid),{email:user.email||'',name:'',role:'master',createdAt:Timestamp.fromDate(new Date())}).catch(()=>{});
  return 'master';
}
onAuthStateChanged(auth,async user=>{
  const token=++epoch;
  closeEditor(true);me=null;records=[];document.getElementById('records').replaceChildren();
  let role=null;
  if(user){try{role=await resolveRole(user);}catch(e){console.error(e);}if(token!==epoch)return;}
  const allowed=!!role;
  document.getElementById('login-section').hidden=allowed;dashboardEl.hidden=!allowed;
  if(user&&!allowed){logoutNotice='관리자 권한이 없는 계정입니다.';await signOut(auth);return;}
  if(!allowed){const notice=logoutNotice;logoutNotice='';message(notice,!!notice);return;}
  markActive();me={uid:user.uid,email:user.email||'',role};
  document.getElementById('admin-email').textContent=me.email||'이메일 정보 없음';
  document.getElementById('admin-role').textContent=roleNames[role];
  document.getElementById('tab-admins').hidden=!isMaster();
  message('로그인되었습니다. 저장하면 공개 사이트에 반영됩니다.');
  selectTab('news',true);
});

/* ---------- 메뉴 ---------- */
const menuButtons=[...document.querySelectorAll('#dashboard .tabs [role=tab]')];
function selectTab(selected,force=false){
  if(selected==='admins'&&!isMaster())return;
  if(!force&&selected===tab)return;
  tab=selected;search.value='';filter.value='all';visible=PAGE;records=[];
  document.getElementById('records').replaceChildren();
  document.getElementById('list-title').textContent=titles[tab];
  document.getElementById('result-count').textContent='';
  for(const b of menuButtons){const active=b.dataset.collection===tab;b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;}
  document.getElementById('list-panel').setAttribute('aria-labelledby','tab-'+tab);
  refresh().catch(failure);
}
for(const button of menuButtons){
  button.addEventListener('keydown',e=>{const shown=menuButtons.filter(b=>!b.hidden),i=shown.indexOf(button),n={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:shown.length-1}[e.key];if(n===undefined)return;e.preventDefault();const t=shown[(n+shown.length)%shown.length];t.focus();t.click();});
  button.addEventListener('click',()=>selectTab(button.dataset.collection));
}
document.getElementById('new-record').addEventListener('click',()=>openEditor(null));
search.addEventListener('input',()=>{visible=PAGE;render();});filter.addEventListener('change',()=>{visible=PAGE;render();});

/* ---------- 목록 ---------- */
async function refresh(){
  const token=++epoch,selected=tab;
  if(selected==='admins'&&!isMaster())return;
  const snap=await getDocs(collection(db,selected));
  const originals=selected==='certificates'?await originalCertificates():selected==='progress'?await originalProgress():[];
  if(token!==epoch||!auth.currentUser)return;
  records=snap.docs.map(d=>({id:d.id,...d.data()}));
  if(selected==='progress')records=withoutOriginalCopies(records,originals);
  records.unshift(...originals);
  records.sort(selected==='admins'?(a,b)=>(a.role==='master'?0:1)-(b.role==='master'?0:1)||(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)
    :selected==='certificates'?(a,b)=>a.order-b.order
    :selected==='progress'?compareProgress
    :(a,b)=>(b.publishedAt?.seconds||0)-(a.publishedAt?.seconds||0));
  const newButton=document.getElementById('new-record');
  newButton.textContent=newLabels[selected];
  document.getElementById('filter-wrap').hidden=selected==='admins';
  search.placeholder=selected==='admins'?'이메일·이름 검색':'제목·내용 검색';
  render();
}
const sameRecord=(a,b)=>!!a&&!!b&&(a.originalKey||a.id)===(b.originalKey||b.id);
const label=x=>x.title||x.text||x.stage||x.email||'';
const dateText=t=>t?.toDate?.().toLocaleDateString('ko-KR')||'';
function badge(text,cls){return node('span',text,'badge '+cls);}
const rowKey=x=>x.originalKey||x.id;
const settingsRef=()=>tab==='progress'?progressSettings():originalSettings();
/** 목록 안 토글(스위치). onToggle(다음값)이 true를 돌려주면 저장 성공으로 보고 포커스를 되돌린다. */
function switchEl({checked,on,off,label,kind,key,cls='',onToggle}){
  const b=node('button',undefined,'switch '+cls);b.type='button';b.setAttribute('role','switch');b.setAttribute('aria-checked',String(checked));b.setAttribute('aria-label',label);b.dataset.toggle=kind;b.dataset.row=key;
  b.append(node('span',undefined,'track'),node('span',checked?on:off,'switch-text'));
  b.addEventListener('click',async()=>{if(await onToggle(!checked))document.querySelector('[data-toggle="'+kind+'"][data-row="'+CSS.escape(key)+'"]')?.focus();});
  return b;
}
function publishToggle(x){
  return switchEl({checked:!!x.published,on:'노출',off:'미노출',kind:'live',key:rowKey(x),label:'"'+label(x)+'" 노출 여부',
    onToggle:next=>mutate(async()=>{if(x.originalKey)await setDoc(settingsRef(),{[x.originalKey]:{...x,published:next}},{merge:true});else await setDoc(doc(db,tab,x.id),{published:next},{merge:true});},next?'노출로 변경했습니다.':'미노출로 변경했습니다.')});
}
function typeChip(x){
  const done=x.type!=='plan',next=done?'plan':'done';
  const b=node('button',undefined,'chip '+(done?'is-done':'is-plan'));b.type='button';b.dataset.toggle='type';b.dataset.row=rowKey(x);
  b.setAttribute('aria-label','"'+label(x)+'" 현재 '+(done?'완료':'미완료')+', '+(done?'미완료':'완료')+'로 변경');
  const icon=node('span','⇄','chip-icon');icon.setAttribute('aria-hidden','true');b.append(node('span',done?'완료':'미완료','chip-text'),icon);
  b.addEventListener('click',async()=>{
    const ok=await mutate(()=>x.originalKey?setDoc(progressSettings(),{[x.originalKey]:{...x,type:next}},{merge:true}):setDoc(doc(db,'progress',x.id),{type:next},{merge:true}),next==='done'?'완료로 변경했습니다.':'미완료로 변경했습니다.');
    if(ok)document.querySelector('[data-toggle="type"][data-row="'+CSS.escape(rowKey(x))+'"]')?.focus();
  });
  return b;
}
/** 탭별 표 열 정의: [머리글, 셀 내용(x,i,전체), 클래스] */
const columns={
  news:[['번호',(x,i,all)=>String(all.length-i),'col-num'],['제목',x=>x.title,'col-title'],['게시일',x=>dateText(x.publishedAt),'col-date'],['노출',publishToggle,'col-state']],
  certificates:[['순서',x=>String(x.order??''),'col-num'],['인증서명',x=>x.title,'col-title'],['인증 연월',x=>formatCertificateDate(x.certifiedAt)||'날짜 미입력','col-date'],['노출',publishToggle,'col-state']],
  progress:[['기간',x=>periodText(x),'col-date'],['내용',x=>x.text,'col-title'],['구분',typeChip,'col-state'],['노출',publishToggle,'col-state']],
  admins:[['이메일',x=>{const s=node('span',x.email);if(x.id===me?.uid)s.append(node('span',' (본인)','note-inline'));return s;},'col-title'],['이름',x=>x.name||'-','col-name'],['권한',x=>badge(roleNames[x.role]||'일반',x.role==='master'?'is-master':'is-general'),'col-state'],['등록일',x=>dateText(x.createdAt),'col-date']]
};
function actionButton(text,cls,handler){const b=node('button',text,'btn btn-sm '+cls);b.type='button';b.addEventListener('click',handler);return b;}
function rowActions(x){
  return [actionButton('수정','btn-line',()=>openEditor(x))];
}
/** 삭제: 확인 후 삭제하고 성공 여부를 돌려준다. 수정 팝업 안의 삭제 버튼에서 호출한다. */
async function deleteRecord(x){
  if(tab==='admins'){
    if(!await askConfirm('관리자를 삭제할까요?','"'+x.email+'" 계정의 관리자 권한이 즉시 해제되며 되돌릴 수 없습니다.','삭제',true))return false;
    return mutate(()=>deleteDoc(doc(db,'admins',x.id)),'관리자를 삭제했습니다.');
  }
  if(!await askConfirm('이 항목을 삭제할까요?','"'+label(x)+'" 항목이 삭제되며 되돌릴 수 없습니다.'+(recordImages(x).length?' 본문에 넣은 이미지 파일도 함께 삭제됩니다.':''),'삭제',true))return false;
  return mutate(async()=>{if(x.originalKey)await setDoc(settingsRef(),{[x.originalKey]:false},{merge:true});else await deleteDoc(doc(db,tab,x.id));if(tab==='news')await removeImages(recordImages(x));else if(x.imageUrl){try{await deleteObject(ref(storage,x.imageUrl));}catch(e){message('문서는 삭제됐습니다. 이미지 파일 정리가 필요합니다.',true);}}},'삭제했습니다.');
}
function render(){
  const list=document.getElementById('records');list.replaceChildren();
  const q=search.value.trim().toLowerCase(),f=filter.value;
  const shown=records.filter(x=>(!q||(label(x)+' '+(x.name||'')).toLowerCase().includes(q))&&(tab==='admins'||f==='all'||(f==='live'?x.published:!x.published)));
  document.getElementById('result-count').textContent=(q||f!=='all'?records.length+'건 중 '+shown.length+'건':'총 '+records.length+'건');
  if(!shown.length){list.append(node('p',records.length?'조건에 맞는 항목이 없습니다.':'등록된 항목이 없습니다.','empty'));return;}
  const cols=columns[tab],table=node('table',undefined,'data-table'),head=node('tr');
  table.append(node('caption',titles[tab]+' 목록','sr-only'));
  for(const [h,,cls] of cols){const th=node('th',h,cls);th.scope='col';head.append(th);}
  const thAction=node('th','관리','col-actions');thAction.scope='col';head.append(thAction);
  const thead=node('thead');thead.append(head);const tbody=node('tbody');
  shown.slice(0,visible).forEach((x,i)=>{
    const tr=node('tr',undefined,'record'+(sameRecord(editing,x)?' is-editing':''));
    for(const [h,cell,cls] of cols){const td=node('td',undefined,cls);td.dataset.label=h;const v=cell(x,i,shown);if(v instanceof Node)td.append(v);else td.textContent=v??'';tr.append(td);}
    const td=node('td',undefined,'col-actions');td.dataset.label='관리';const wrap=node('div',undefined,'rec-actions');wrap.append(...rowActions(x));td.append(wrap);tr.append(td);
    tbody.append(tr);
  });
  table.append(thead,tbody);
  const scroller=node('div',undefined,'table-wrap');scroller.append(table);list.append(scroller);
  if(shown.length>visible){const more=node('button','더 보기 ('+(shown.length-visible)+'건 남음)','btn btn-line more');more.type='button';more.addEventListener('click',()=>{visible+=PAGE;render();});list.append(more);}
}

/* ---------- 추가·수정 팝업 ---------- */
/** 저장하지 않은 본문 이미지 업로드를 지운다. */
function discardUploads(){const urls=pendingUploads;pendingUploads=[];if(urls.length)removeImages(urls);}
async function openEditor(x){
  if(editorDialog.open&&!await discardOk())return;
  edit(x);
  if(!editorDialog.open)editorDialog.showModal();
  form.querySelector('input:not([type=file]):not([readonly]),textarea,select')?.focus();
}
async function closeEditor(force=false){
  if(!editorDialog.open)return true;
  if(!force&&!await discardOk())return false;
  editorDialog.close();discardUploads();editing=null;dirty=false;form.replaceChildren();render();
  return true;
}
editorDialog.addEventListener('cancel',e=>{e.preventDefault();closeEditor();});
document.getElementById('editor-close').addEventListener('click',()=>closeEditor());
form.addEventListener('input',e=>{dirty=true;clearError(e.target);});

function clearError(el){if(!el||!el.id)return;document.getElementById(el.id+'-error')?.remove();if(el.getAttribute('aria-invalid')){el.removeAttribute('aria-invalid');if(el.dataset.desc)el.setAttribute('aria-describedby',el.dataset.desc);else el.removeAttribute('aria-describedby');}}
function showError(el,text){const p=node('p',text,'field-error');p.id=el.id+'-error';el.dataset.desc=el.getAttribute('aria-describedby')||'';el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',((el.dataset.desc?el.dataset.desc+' ':'')+p.id));(el.closest('.date-field')||el).after(p);}
function validateForm(){let first=null;const editorArea=document.getElementById('body-editor');if(editorArea){clearError(editorArea);if(!editorArea.textContent.trim()&&!editorArea.querySelector('img')){showError(editorArea,'필수 입력 항목입니다.');first=editorArea;}}const sd=form.elements.startDate,ed=form.elements.endDate;if(sd&&ed)ed.setCustomValidity(ed.value&&sd.value&&ed.value<sd.value?'range':'');const pd=form.elements.publishedDate;if(pd)pd.setCustomValidity(pd.value&&new RegExp('^'+DATE_PATTERNS.date+'$').test(pd.value)&&!realDate(pd.value)?'date':'');for(const el of form.elements){if(!el.id||el.type==='submit'||el.type==='button')continue;clearError(el);if(!el.validity.valid){showError(el,el.validity.customError?(el.dataset.kind&&el.validationMessage==='date'?'존재하지 않는 날짜입니다. 연·월·일을 확인해 주세요.':'종료일은 시작일과 같거나 이후여야 합니다.'):el.validity.patternMismatch?(el.dataset.kind==='date'?'날짜는 YYYY-MM-DD 형식(연도 4자리, 월·일 2자리 숫자)으로 입력해 주세요.':'연월은 YYYY-MM 형식(연도 4자리, 월 2자리 숫자)으로 입력해 주세요.'):el.validity.valueMissing?'필수 입력 항목입니다.':el.validity.tooLong?el.maxLength+'자 이내로 입력해 주세요.':el.validity.tooShort?el.minLength+'자 이상 입력해 주세요.':'입력 형식을 확인해 주세요.');first??=el;}}if(first){first.focus();message('입력 내용을 확인해 주세요.',true);return false;}return true;}
function field(name,label,type='text',value='',required=true,max){const l=node('label',label);l.htmlFor=name;if(type!=='checkbox'){const mark=node('span',required?' *':' (선택)',required?'req':'opt');if(required)mark.setAttribute('aria-hidden','true');l.append(mark);}let el=node(type==='textarea'?'textarea':type==='select'?'select':'input');el.id=el.name=name;if(!['textarea','select'].includes(type))el.type=type;if(type==='checkbox')el.checked=!!value;else el.value=value??'';el.required=required;if(max)el.maxLength=max;if(type==='checkbox'){const row=node('div',undefined,'check-row');row.append(el,l);form.append(row);return el;}form.append(l,el);return el;}
/* ---------- 날짜 입력 규칙 ----------
 * 연도는 숫자 4자리, 월·일은 숫자 2자리만 입력된다(YYYY-MM / YYYY-MM-DD).
 * 숫자 외 문자는 지워지고, 연도 5자리 이상은 입력되지 않으며, 월·일 한 자리는 0을 붙여 맞춘다.
 * 달력 버튼은 브라우저 날짜 선택기를 열어 선택한 값을 같은 형식으로 채운다. */
const DATE_PATTERNS={month:'\\d{4}-(0[1-9]|1[0-2])',date:'\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])'};
function maskDate(raw,kind){
  const d=String(raw).replace(/\D/g,'').slice(0,kind==='month'?6:8);
  let out=d.slice(0,4);
  if(d.length>4){let m=d.slice(4,6);if(m.length===1&&Number(m)>1)m='0'+m;out+='-'+m;
    if(kind==='date'&&d.length>6){let day=d.slice(6,8);if(day.length===1&&Number(day)>3)day='0'+day;out+='-'+day;}}
  return out;
}
function padDate(v,kind){
  const parts=String(v).split('-');
  if(parts[1]&&parts[1].length===1)parts[1]='0'+parts[1];
  if(kind==='date'&&parts[2]&&parts[2].length===1)parts[2]='0'+parts[2];
  return parts.join('-');
}
function realDate(v){const [y,m,d]=v.split('-').map(Number);const t=new Date(y,m-1,d);return t.getFullYear()===y&&t.getMonth()===m-1&&t.getDate()===d;}
function dateField(name,label,kind,value='',required=true){
  const l=node('label',label);l.htmlFor=name;
  const mark=node('span',required?' *':' (선택)',required?'req':'opt');if(required)mark.setAttribute('aria-hidden','true');l.append(mark);
  const wrap=node('div',undefined,'date-field');
  const input=node('input');input.id=input.name=name;input.type='text';input.inputMode='numeric';input.autocomplete='off';input.required=required;
  input.dataset.kind=kind;input.maxLength=kind==='month'?7:10;input.pattern=DATE_PATTERNS[kind];input.placeholder=kind==='month'?'YYYY-MM':'YYYY-MM-DD';
  input.value=value?padDate(maskDate(value,kind),kind):'';
  input.addEventListener('input',()=>{input.value=maskDate(input.value,kind);});
  input.addEventListener('blur',()=>{input.value=padDate(input.value,kind);});
  const picker=node('input',undefined,'date-native');picker.type=kind;picker.tabIndex=-1;picker.setAttribute('aria-hidden','true');picker.min=kind==='month'?'1900-01':'1900-01-01';picker.max=kind==='month'?'2099-12':'2099-12-31';
  const open=node('button','달력','btn btn-line btn-sm');open.type='button';open.setAttribute('aria-label',label+' 달력에서 선택');
  open.addEventListener('click',()=>{picker.value=new RegExp('^'+DATE_PATTERNS[kind]+'$').test(input.value)?input.value:'';try{picker.showPicker();}catch(e){picker.focus();picker.click();}});
  picker.addEventListener('change',()=>{if(picker.value){input.value=maskDate(picker.value,kind);input.dispatchEvent(new Event('input',{bubbles:true}));}});
  wrap.append(input,open,picker);form.append(l,wrap);return input;
}
function options(select,list,value){for(const [v,t] of list){const op=node('option',t);op.value=v;select.append(op);}select.value=value;}
/* 툴바 아이콘(Lucide, ISC 라이선스). 고정 문자열만 쓴다. */
const ICONS={
  heading:'<path d="M6 12h12"/><path d="M6 20V4"/><path d="M18 20V4"/>',
  bold:'<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
  italic:'<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>',
  underline:'<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
  insertUnorderedList:'<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  insertOrderedList:'<path d="M10 12h11"/><path d="M10 18h11"/><path d="M10 6h11"/><path d="M4 10h2"/><path d="M4 6h1v4"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  quote:'<path d="M17 6H3"/><path d="M21 12H8"/><path d="M21 18H8"/><path d="M3 12v6"/>',
  link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  unlink:'<path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71"/><line x1="8" x2="8" y1="2" y2="5"/><line x1="2" x2="5" y1="8" y2="8"/><line x1="16" x2="16" y1="19" y2="22"/><line x1="19" x2="22" y1="16" y2="16"/>',
  image:'<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  removeFormat:'<path d="M4 7V4h16v3"/><path d="M5 20h6"/><path d="M13 4 8 20"/><path d="m15 15 5 5"/><path d="m20 15-5 5"/>',
  undo:'<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  redo:'<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>',
  maximize:'<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>',
  minimize:'<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" x2="21" y1="10" y2="3"/><line x1="3" x2="10" y1="21" y2="14"/>',
  spinner:'<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'
};
function svgIcon(name){const t=document.createElement('template');t.innerHTML='<svg class="ico" aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+ICONS[name]+'</svg>';return t.content.firstChild;}
/* ---------- 팝업 크게 보기(확대/축소). 선택은 이 브라우저에 기억한다. ---------- */
const sizeButton=document.getElementById('editor-size');
function setWide(on){editorDialog.classList.toggle('is-wide',on);sizeButton.setAttribute('aria-pressed',String(on));const t=on?'원래 크기로':'크게 보기';sizeButton.setAttribute('aria-label',t);sizeButton.title=t;sizeButton.replaceChildren(svgIcon(on?'minimize':'maximize'));try{localStorage.setItem('adminEditorWide',on?'1':'0');}catch{}}
let wideSaved=false;try{wideSaved=localStorage.getItem('adminEditorWide')==='1';}catch{}
setWide(wideSaved);
sizeButton.addEventListener('click',()=>setWide(!editorDialog.classList.contains('is-wide')));
/* ---------- 뉴스 본문 에디터 ----------
 * contenteditable + 서식 버튼. 저장 시 HTML(bodyFormat 'html')로 정리해 저장한다.
 * 본문 이미지는 WebP로 변환해 Storage news/ 폴더에 올리고, 저장하지 않고 닫으면 지운다. */
let pendingUploads=[];
const STORAGE_HOST='firebasestorage.googleapis.com';
/** 본문 HTML에서 이 사이트 Storage에 올린 이미지 주소만 뽑는다. */
const normUrl=u=>{try{return new URL(u).href;}catch{return '';}};
const ownImage=u=>{try{const x=new URL(u);return x.hostname===STORAGE_HOST&&x.pathname.includes('/o/news%2F');}catch{return false;}};
function storedImages(html){const box=new DOMParser().parseFromString(String(html||''),'text/html');return [...box.images].map(i=>normUrl(i.getAttribute('src')||'')).filter(ownImage);}
function recordImages(x){if(!x)return [];const list=x.bodyFormat==='html'?storedImages(x.body):[];if(x.imageUrl&&ownImage(x.imageUrl))list.push(normUrl(x.imageUrl));return [...new Set(list)];}
const removeImages=urls=>Promise.all(urls.map(u=>deleteObject(ref(storage,u)).catch(()=>{})));
function newsEditor(record){
  const l=node('label','본문');l.id='body-label';const mark=node('span',' *','req');mark.setAttribute('aria-hidden','true');l.append(mark);
  const box=node('div',undefined,'rte');
  const toolbar=node('div',undefined,'rte-tools');toolbar.setAttribute('role','toolbar');toolbar.setAttribute('aria-label','본문 서식');toolbar.setAttribute('aria-controls','body-editor');
  const area=node('div',undefined,'rte-area');area.id='body-editor';area.contentEditable='true';area.setAttribute('role','textbox');area.setAttribute('aria-multiline','true');area.setAttribute('aria-labelledby','body-label');area.setAttribute('aria-required','true');area.dataset.placeholder='내용을 입력해 주세요.';
  // 기존 글은 형식에 맞춰 HTML로 바꿔 불러온다. 예전 대표 이미지는 본문 맨 앞으로 옮긴다.
  let html=record?(record.bodyFormat==='html'?sanitizeNewsHtml(record.body):legacyNewsHtml(record.body,record.bodyFormat||'plain')):'';
  if(record?.imageUrl&&safeImage(record.imageUrl)&&!storedImages(html).includes(normUrl(record.imageUrl))){const p=document.createElement('p'),im=document.createElement('img');im.src=safeImage(record.imageUrl);im.alt=record.imageAlt||'';p.append(im);html=p.outerHTML+html;}
  area.innerHTML=sanitizeNewsHtml(html)||'<p><br></p>';
  const sync=()=>{area.classList.toggle('is-empty',!area.textContent.trim()&&!area.querySelector('img'));};
  const exec=(cmd,value)=>{area.focus();document.execCommand('defaultParagraphSeparator',false,'p');document.execCommand(cmd,false,value);sync();updateState();area.dispatchEvent(new Event('input',{bubbles:true}));};
  const file=node('input');file.type='file';file.accept='image/jpeg,image/png,image/webp';file.hidden=true;file.tabIndex=-1;
  let savedRange=null;
  const blockOf=()=>String(document.queryCommandValue('formatBlock')||'').toLowerCase().replace(/[<>]/g,'');
  const tools=[
    ['소제목','heading',()=>exec('formatBlock',blockOf()==='h3'?'<p>':'<h3>')],
    ['굵게','bold',()=>exec('bold'),'Ctrl+B'],
    ['기울임','italic',()=>exec('italic'),'Ctrl+I'],
    ['밑줄','underline',()=>exec('underline'),'Ctrl+U'],
    ['글머리 목록','insertUnorderedList',()=>exec('insertUnorderedList')],
    ['번호 목록','insertOrderedList',()=>exec('insertOrderedList')],
    ['인용','quote',()=>exec('formatBlock',blockOf()==='blockquote'?'<p>':'<blockquote>')],
    ['링크','link',()=>{const sel=getSelection();if(!sel.rangeCount||sel.isCollapsed||!area.contains(sel.anchorNode)){message('링크로 만들 글자를 먼저 선택해 주세요.',true);return;}const range=sel.getRangeAt(0);const url=prompt('연결할 주소를 입력해 주세요. (https://...)','https://');if(!url)return;let href='';try{const u=new URL(url.trim());if(['https:','http:','mailto:','tel:'].includes(u.protocol))href=u.href;}catch{}if(!href){message('주소 형식을 확인해 주세요.',true);return;}sel.removeAllRanges();sel.addRange(range);exec('createLink',href);}],
    ['링크 해제','unlink',()=>exec('unlink')],
    ['이미지','image',()=>{const sel=getSelection();savedRange=sel.rangeCount&&area.contains(sel.anchorNode)?sel.getRangeAt(0).cloneRange():null;file.click();}],
    ['서식 지우기','removeFormat',()=>{exec('removeFormat');exec('formatBlock','<p>');}],
    ['실행 취소','undo',()=>exec('undo'),'Ctrl+Z'],
    ['다시 실행','redo',()=>exec('redo'),'Ctrl+Shift+Z']
  ];
  const stateful={bold:1,italic:1,underline:1,insertUnorderedList:1,insertOrderedList:1};
  const buttons=[];
  for(const [text,cmd,run,key] of tools){
    const b=node('button',undefined,'rte-btn');b.type='button';b.dataset.cmd=cmd;b.tabIndex=buttons.length?-1:0;b.setAttribute('aria-label',text);b.title=key?text+' ('+key+')':text;b.append(svgIcon(ICONS[cmd]?cmd:'heading'));
    if(stateful[cmd]||cmd==='heading'||cmd==='quote')b.setAttribute('aria-pressed','false');
    // 버튼을 눌러도 본문 선택 영역이 풀리지 않게 한다.
    b.addEventListener('mousedown',e=>e.preventDefault());
    b.addEventListener('click',run);
    if(['insertUnorderedList','link','image','undo'].includes(cmd))toolbar.append(node('span',undefined,'rte-sep'));
    toolbar.append(b);buttons.push(b);
  }
  // 툴바는 방향키로 이동(탭 한 번으로 본문까지 이동 가능).
  toolbar.addEventListener('keydown',e=>{const i=buttons.indexOf(document.activeElement),n={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:buttons.length-1}[e.key];if(i<0||n===undefined)return;e.preventDefault();buttons[i].tabIndex=-1;const t=buttons[(n+buttons.length)%buttons.length];t.tabIndex=0;t.focus();});
  function updateState(){
    if(!form.contains(area)){document.removeEventListener('selectionchange',updateState);return;}
    if(!area.contains(getSelection().anchorNode))return;
    const block=blockOf();
    for(const b of buttons){const c=b.dataset.cmd;if(!b.hasAttribute('aria-pressed'))continue;let on=false;try{on=c==='heading'?block==='h3':c==='quote'?block==='blockquote':document.queryCommandState(c);}catch{}b.setAttribute('aria-pressed',String(on));}
  }
  document.addEventListener('selectionchange',updateState);
  area.addEventListener('input',sync);
  area.addEventListener('keydown',e=>{
    const mod=e.ctrlKey||e.metaKey;if(!mod)return;const k=e.key.toLowerCase();
    if(k==='b'||k==='i'||k==='u'){e.preventDefault();exec({b:'bold',i:'italic',u:'underline'}[k]);}
  });
  // 붙여넣기: 다른 문서의 글꼴·색·표 등은 걷어내고 허용된 서식만 남긴다. 클립보드 이미지는 업로드한다.
  area.addEventListener('paste',e=>{
    const data=e.clipboardData;if(!data)return;
    const image=[...data.files].find(f=>f.type.startsWith('image/'));
    if(image&&!data.getData('text/plain')){e.preventDefault();savedRange=getSelection().rangeCount?getSelection().getRangeAt(0).cloneRange():null;insertImage(image);return;}
    e.preventDefault();
    const rich=data.getData('text/html');let html;
    if(rich)html=sanitizeNewsHtml(rich);
    else{const esc=t=>t.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));const parts=data.getData('text/plain').replace(/\r\n?/g,'\n').split(/\n{2,}/);html=parts.length>1?parts.map(p=>'<p>'+esc(p).replace(/\n/g,'<br>')+'</p>').join(''):esc(parts[0]||'').replace(/\n/g,'<br>');}
    if(html)exec('insertHTML',html);
  });
  area.addEventListener('drop',e=>{const image=[...(e.dataTransfer?.files||[])].find(f=>f.type.startsWith('image/'));if(!image)return;e.preventDefault();const pos=document.caretRangeFromPoint?.(e.clientX,e.clientY);savedRange=pos||null;insertImage(image);});
  async function insertImage(f){
    const imageButton=buttons.find(b=>b.dataset.cmd==='image');imageButton.disabled=true;imageButton.classList.add('is-busy');imageButton.replaceChildren(svgIcon('spinner'));imageButton.setAttribute('aria-label','이미지 업로드 중');
    try{
      const blob=await convertImage(f);
      const target=ref(storage,'news/'+crypto.randomUUID()+'.webp');
      await uploadBytes(target,blob,{contentType:'image/webp'});
      const url=normUrl(await getDownloadURL(target));pendingUploads.push(url);
      if(!form.contains(area))return;  // 업로드 중 팝업을 닫았으면 끼워 넣지 않는다(닫을 때 정리됨).
      area.focus();const sel=getSelection();sel.removeAllRanges();if(savedRange&&area.contains(savedRange.startContainer))sel.addRange(savedRange);else{const r=document.createRange();r.selectNodeContents(area);r.collapse(false);sel.addRange(r);}
      exec('insertHTML','<img src="'+url.replace(/"/g,'&quot;')+'" alt=""><br>');
      message('이미지를 넣었습니다.');
    }catch(e){failure(e);}
    finally{imageButton.disabled=false;imageButton.classList.remove('is-busy');imageButton.replaceChildren(svgIcon('image'));imageButton.setAttribute('aria-label','이미지');file.value='';savedRange=null;}
  }
  file.addEventListener('change',()=>{if(file.files[0])insertImage(file.files[0]);});
  const guide=node('p','이미지: JPG, PNG, WebP · 원본 20MB 이하. 긴 변 최대 1600px, 1MB 미만의 WebP로 변환해 올립니다. 붙여넣기·끌어 놓기로도 넣을 수 있습니다.','note');guide.id='body-guide';area.setAttribute('aria-describedby',guide.id);area.dataset.desc=guide.id;
  box.append(toolbar,area);form.append(l,box,file,guide);sync();
  return area;
}
function adminEditor(x){
  const self=x?.id===me.uid;
  const email=field('adminEmail','이메일','email',x?.email,true,200);email.autocomplete='off';
  if(x){email.readOnly=true;email.required=false;email.previousElementSibling.querySelector('.req,.opt')?.remove();}
  field('adminName','이름','text',x?.name,false,50);
  if(!x){const pw=field('adminPassword','초기 비밀번호','password','',true,100);pw.minLength=6;pw.autocomplete='new-password';const g=node('p','6자 이상. 추가한 관리자에게 별도로 전달하고, 첫 로그인 후 비밀번호 초기화로 변경하도록 안내해 주세요.','note');g.id='admin-password-guide';pw.setAttribute('aria-describedby',g.id);form.append(g);}
  const role=field('role','권한','select');options(role,[['general','일반 — 콘텐츠 관리만 가능'],['master','마스터 — 관리자 관리 포함 전체 기능']],x?.role||'general');
  if(self||x?.id===ADMIN_UID){role.disabled=true;form.append(node('p',self?'본인 계정의 권한은 변경할 수 없습니다.':'최초 마스터 계정의 권한은 변경할 수 없습니다.','note'));}
  if(x){
    const box=node('div',undefined,'reset-box');box.append(node('h3','비밀번호 초기화'),node('p','이 이메일로 비밀번호 재설정 링크를 보냅니다. 링크에서 새 비밀번호를 정하면 기존 비밀번호는 사용할 수 없습니다.','note'));
    box.append(actionButton('비밀번호 초기화 메일 보내기','btn-line',async()=>{
      if(!await askConfirm('비밀번호를 초기화할까요?','"'+x.email+'"(으)로 비밀번호 재설정 메일을 보냅니다.','메일 보내기'))return;
      try{await sendPasswordResetEmail(auth,x.email);message('비밀번호 재설정 메일을 보냈습니다.');}catch(e){failure(e);}
    }));
    form.append(box);
  }
}
/** 팝업 공통: 공개 사이트 노출 토글(목록 스위치와 같은 모양). 새 항목은 꺼진 상태로 시작한다. */
function publishField(on){
  const row=node('div',undefined,'switch-row');
  const l=node('span','공개 사이트에 게시','switch-label');l.id='published-label';
  const b=node('button',undefined,'switch');b.type='button';b.id='published';b.setAttribute('role','switch');b.setAttribute('aria-checked',String(on));b.setAttribute('aria-labelledby','published-label');
  const text=node('span',on?'노출':'미노출','switch-text');b.append(node('span',undefined,'track'),text);
  b.addEventListener('click',()=>{const next=b.getAttribute('aria-checked')!=='true';b.setAttribute('aria-checked',String(next));text.textContent=next?'노출':'미노출';dirty=true;});
  row.append(l,b);form.append(row);return b;
}
function edit(x){
  discardUploads();editing=x;dirty=false;form.replaceChildren();
  const noun=tab==='admins'?'관리자':'항목';
  document.getElementById('editor-title').textContent=titles[tab]+' · '+(x?noun+' 수정':noun+' 추가');
  form.append(node('p','* 표시는 필수 입력입니다.','note'));
  if(tab==='admins')adminEditor(x);
  if(tab==='news'){field('title','제목','text',x?.title,true,200);newsEditor(x);const dt=x?.publishedAt?.toDate?.()||new Date();const local=new Date(dt.getTime()-dt.getTimezoneOffset()*60000).toISOString().slice(0,16);dateField('publishedDate','게시일','date',local.slice(0,10));}
  if(tab==='certificates'){dateField('certifiedAt','인증 연월','month',x?.certifiedAt?.slice(0,7));field('title','인증서명','text',x?.title,true,200);field('order','표시 순서','number',x?.order??records.length).step='1';}
  if(tab==='progress'){dateField('startDate','시작일','month',x?.startDate||x?.sortKey||'');dateField('endDate','종료일','month',x?.endDate||'',false);form.append(node('p','종료일을 비워 두면 시작일만 표시됩니다. 목록은 시작일 순서로 정렬됩니다.','note'));field('text','내용','textarea',x?.text);options(field('type','구분','select'),[['plan','미완료'],['done','완료']],x?.type||'done');}
  if(tab!=='admins')publishField(x?.published===true);
  const actions=node('div',undefined,'form-actions');const save=node('button',tab==='admins'&&!x?'관리자 추가':'저장','btn btn-primary');save.type='submit';actions.append(save);
  if(x&&!(tab==='admins'&&(x.id===me?.uid||x.id===ADMIN_UID))){const del=actionButton('삭제','btn-danger',async()=>{if(await deleteRecord(x))closeEditor(true);});del.classList.add('btn-delete');actions.append(del);}
  actions.querySelectorAll('.btn-sm').forEach(b=>b.classList.remove('btn-sm'));
  form.append(actions);render();
}
export async function convertImage(file){if(file.size>20*1024*1024)throw Error('20MB 이하의 이미지를 선택해 주세요.');if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('JPG, PNG, WebP만 업로드할 수 있습니다.');const bitmap=await createImageBitmap(file);const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();for(const q of [.86,.76,.64,.5,.35]){const blob=await new Promise(r=>canvas.toBlob(r,'image/webp',q));if(!blob||blob.type!=='image/webp')throw Error('이 브라우저에서는 WebP 변환을 지원하지 않습니다.');if(blob.size<1024*1024)return blob;}throw Error('변환 후 1MB 미만이 되지 않았습니다. 더 작은 이미지를 선택해 주세요.');}
/** 게시일(YYYY-MM-DD) → 게시 시점. 시각 입력은 없다.
 * 게시일을 바꾸지 않았으면 기존 시점을 그대로 두고, 바꿨거나 새 글이면 그 날짜에 지금 시각을 붙여 같은 날 글끼리 작성 순서가 유지되게 한다. */
function publishedAtFor(date,previous){
  const old=previous?.toDate?.();
  const ymd=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
  if(old&&ymd(old)===date)return previous;
  const [y,m,d]=date.split('-').map(Number),now=new Date();
  return Timestamp.fromDate(new Date(y,m-1,d,now.getHours(),now.getMinutes(),now.getSeconds()));
}
/** 저장 작업 실행. 성공하면 true. */
async function mutate(action,done='저장했습니다. 공개 사이트에 반영됩니다.'){
  if(busy)return false;busy=true;
  const buttons=[...document.querySelectorAll('#dashboard button,#editor-dialog button')];buttons.forEach(b=>b.disabled=true);
  try{await action();await refresh();message(done);return true;}
  catch(e){failure(e);return false;}
  finally{busy=false;buttons.forEach(b=>b.disabled=false);}
}
async function saveAdmin(previous,values){
  if(!isMaster())throw Object.assign(Error('관리자 관리 권한이 없습니다.'),{code:'permission-denied'});
  const name=String(values.get('adminName')||'').trim(),now=Timestamp.fromDate(new Date());
  const keepRole=previous&&(previous.id===me.uid||previous.id===ADMIN_UID);
  const role=keepRole?previous.role:values.get('role')==='master'?'master':'general';
  if(previous){await setDoc(doc(db,'admins',previous.id),{email:previous.email,name,role,createdAt:previous.createdAt||now,updatedAt:now});return;}
  const email=String(values.get('adminEmail')||'').trim().toLowerCase();
  if(records.some(r=>r.email?.toLowerCase()===email))throw Error('이미 등록된 관리자 이메일입니다.');
  const uid=await createAuthUser(email,String(values.get('adminPassword')||''));
  await setDoc(doc(db,'admins',uid),{email,name,role,createdAt:now});
}
form.addEventListener('submit',async e=>{e.preventDefault();if(!validateForm())return;const selected=tab,previous=editing,values=new FormData(form);
  const ok=await mutate(async()=>{
    if(selected==='admins')return saveAdmin(previous,values);
    const data={};for(const key of selected==='news'?['title']:selected==='certificates'?['title','certifiedAt']:['startDate','endDate','text','type'])data[key]=String(values.get(key)||'').trim();data.published=document.getElementById('published')?.getAttribute('aria-checked')==='true';if(selected==='news'){data.body=sanitizeNewsHtml(document.getElementById('body-editor').innerHTML);data.bodyFormat='html';data.publishedAt=publishedAtFor(String(values.get('publishedDate')),previous?.publishedAt);}if(selected==='certificates'){data.order=Number(values.get('order'));data.dateExample=false;}if(selected==='progress'){data.date=periodText(data);data.sortKey=data.startDate;if(previous?.order!=null)data.order=previous.order;}if(selected==='certificates'){data.imageUrl=previous?.imageUrl||'';data.imageAlt=previous?.imageAlt||'';}if(previous?.originalKey)await setDoc(selected==='progress'?progressSettings():originalSettings(),{[previous.originalKey]:data},{merge:true});else if(previous)await setDoc(doc(db,selected,previous.id),data);else await addDoc(collection(db,selected),data);if(selected==='news'){const kept=new Set(storedImages(data.body)),unused=[...recordImages(previous),...pendingUploads].filter(u=>!kept.has(u));pendingUploads=[];await removeImages(unused);}
  },selected==='admins'?(previous?'관리자 정보를 저장했습니다.':'관리자를 추가했습니다.'):undefined);
  if(ok)closeEditor(true);
});

import {originalProgress,progressSettings,periodText,compareProgress} from './progress.js?v=c9e8bb44a10a';
import {originalCertificates,originalSettings,formatCertificateDate} from './certificates.js';
import {renderNewsBody} from './news-body.js';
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
function askConfirm(title,body,ok,danger=false){const d=document.getElementById('confirm-dialog'),okButton=document.getElementById('confirm-ok');document.getElementById('confirm-title').textContent=title;document.getElementById('confirm-body').textContent=body;okButton.textContent=ok;okButton.className='btn '+(danger?'btn-danger':'btn-primary');return new Promise(resolve=>{d.addEventListener('close',()=>resolve(d.returnValue==='ok'),{once:true});d.returnValue='cancel';d.showModal();document.getElementById('confirm-cancel').focus();});}
async function discardOk(){return !dirty||await askConfirm('저장하지 않은 변경사항','작성 중인 내용이 사라집니다. 계속할까요?','계속하기',true);}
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
  if(selected==='progress'){const own=new Set(originals.map(o=>o.text));records=records.filter(r=>!own.has(r.text));}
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
function typeToggle(x){
  return switchEl({checked:x.type!=='plan',on:'완료',off:'미완료',kind:'type',key:rowKey(x),cls:'is-type',label:'"'+label(x)+'" 완료 여부',
    onToggle:next=>mutate(()=>x.originalKey?setDoc(progressSettings(),{[x.originalKey]:{...x,type:next?'done':'plan'}},{merge:true}):setDoc(doc(db,'progress',x.id),{type:next?'done':'plan'},{merge:true}),next?'완료로 변경했습니다.':'미완료로 변경했습니다.')});
}
/** 탭별 표 열 정의: [머리글, 셀 내용(x,i,전체), 클래스] */
const columns={
  news:[['번호',(x,i,all)=>String(all.length-i),'col-num'],['제목',x=>x.title,'col-title'],['게시일',x=>dateText(x.publishedAt),'col-date'],['노출',publishToggle,'col-state']],
  certificates:[['순서',x=>String(x.order??''),'col-num'],['인증서명',x=>x.title,'col-title'],['인증 연월',x=>formatCertificateDate(x.certifiedAt)||'날짜 미입력','col-date'],['노출',publishToggle,'col-state']],
  progress:[['기간',x=>periodText(x),'col-date'],['내용',x=>x.text,'col-title'],['구분',typeToggle,'col-state'],['노출',publishToggle,'col-state']],
  admins:[['이메일',x=>{const s=node('span',x.email);if(x.id===me?.uid)s.append(node('span',' (본인)','note-inline'));return s;},'col-title'],['이름',x=>x.name||'-','col-name'],['권한',x=>badge(roleNames[x.role]||'일반',x.role==='master'?'is-master':'is-general'),'col-state'],['등록일',x=>dateText(x.createdAt),'col-date']]
};
function actionButton(text,cls,handler){const b=node('button',text,'btn btn-sm '+cls);b.type='button';b.addEventListener('click',handler);return b;}
function rowActions(x){
  const actions=[actionButton('수정','btn-line',()=>openEditor(x))];
  if(tab==='admins'){
    if(x.id!==me.uid&&x.id!==ADMIN_UID)actions.push(actionButton('삭제','btn-danger',async()=>{
      if(!await askConfirm('관리자를 삭제할까요?','"'+x.email+'" 계정의 관리자 권한이 즉시 해제되며 되돌릴 수 없습니다.','삭제',true))return;
      mutate(()=>deleteDoc(doc(db,'admins',x.id)),'관리자를 삭제했습니다.');
    }));
    return actions;
  }
  actions.push(actionButton('삭제','btn-danger',async()=>{
    if(!await askConfirm('이 항목을 삭제할까요?','"'+label(x)+'" 항목이 삭제되며 되돌릴 수 없습니다.'+(x.imageUrl?' 연결된 이미지 파일도 함께 삭제됩니다.':''),'삭제',true))return;
    mutate(async()=>{if(x.originalKey)await setDoc(settingsRef(),{[x.originalKey]:false},{merge:true});else await deleteDoc(doc(db,tab,x.id));if(x.imageUrl){try{await deleteObject(ref(storage,x.imageUrl));}catch(e){message('문서는 삭제됐습니다. 이미지 파일 정리가 필요합니다.',true);}}});
  }));
  return actions;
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
async function openEditor(x){
  if(editorDialog.open&&!await discardOk())return;
  edit(x);
  if(!editorDialog.open)editorDialog.showModal();
  form.querySelector('input:not([type=file]):not([readonly]),textarea,select')?.focus();
}
async function closeEditor(force=false){
  if(!editorDialog.open)return true;
  if(!force&&!await discardOk())return false;
  editorDialog.close();editing=null;dirty=false;form.replaceChildren();render();
  return true;
}
editorDialog.addEventListener('cancel',e=>{e.preventDefault();closeEditor();});
document.getElementById('editor-close').addEventListener('click',()=>closeEditor());
form.addEventListener('input',e=>{dirty=true;clearError(e.target);});

function clearError(el){if(!el||!el.id)return;document.getElementById(el.id+'-error')?.remove();if(el.getAttribute('aria-invalid')){el.removeAttribute('aria-invalid');if(el.dataset.desc)el.setAttribute('aria-describedby',el.dataset.desc);else el.removeAttribute('aria-describedby');}}
function showError(el,text){const p=node('p',text,'field-error');p.id=el.id+'-error';el.dataset.desc=el.getAttribute('aria-describedby')||'';el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',((el.dataset.desc?el.dataset.desc+' ':'')+p.id));el.after(p);}
function validateForm(){let first=null;const sd=form.elements.startDate,ed=form.elements.endDate;if(sd&&ed)ed.setCustomValidity(ed.value&&sd.value&&ed.value<sd.value?'range':'');for(const el of form.elements){if(!el.id||el.type==='submit'||el.type==='button')continue;clearError(el);if(!el.validity.valid){showError(el,el.validity.customError?'종료일은 시작일과 같거나 이후여야 합니다.':el.validity.valueMissing?'필수 입력 항목입니다.':el.validity.tooLong?el.maxLength+'자 이내로 입력해 주세요.':el.validity.tooShort?el.minLength+'자 이상 입력해 주세요.':'입력 형식을 확인해 주세요.');first??=el;}}if(first){first.focus();message('입력 내용을 확인해 주세요.',true);return false;}return true;}
function field(name,label,type='text',value='',required=true,max){const l=node('label',label);l.htmlFor=name;if(type!=='checkbox'){const mark=node('span',required?' *':' (선택)',required?'req':'opt');if(required)mark.setAttribute('aria-hidden','true');l.append(mark);}let el=node(type==='textarea'?'textarea':type==='select'?'select':'input');el.id=el.name=name;if(!['textarea','select'].includes(type))el.type=type;if(type==='checkbox')el.checked=!!value;else el.value=value??'';el.required=required;if(max)el.maxLength=max;form.append(l,el);return el;}
function options(select,list,value){for(const [v,t] of list){const op=node('option',t);op.value=v;select.append(op);}select.value=value;}
function newsEditor(record) {
  const body = field('body','본문','textarea',record?.body);
  body.dataset.format = record ? record.bodyFormat || 'plain' : 'markdown-basic';
  const toolbar = node('div',undefined,'news-tools');
  toolbar.setAttribute('role','group');
  toolbar.setAttribute('aria-label','본문 편집');
  for (const [label, prefix, suffix] of [['소제목','## ',''],['굵게','**','**'],['글머리 목록','- ','']]) {
    const button = node('button',label,'btn btn-line btn-sm');
    button.type = 'button';
    button.addEventListener('click',()=>{
      let start = body.selectionStart;
      const end = body.selectionEnd;
      if (!suffix) start = body.value.slice(0,start).lastIndexOf('\n') + 1;
      const selected = body.value.slice(start,end) || label;
      const replacement = suffix ? prefix + selected + suffix : selected.split('\n').map(line=>prefix+line).join('\n');
      body.setRangeText(replacement,start,end,'end');
      body.dataset.format = 'markdown-basic';
      body.focus();
      body.setSelectionRange(start+prefix.length,start+replacement.length-suffix.length);
      body.dispatchEvent(new Event('input',{bubbles:true}));
    });
    toolbar.append(button);
  }
  const toggle = node('button','미리보기','btn btn-line btn-sm');
  toggle.type = 'button';
  const preview = node('div',undefined,'news-preview');
  preview.id = 'body-preview';
  preview.hidden = true;
  toggle.setAttribute('aria-controls',preview.id);
  toggle.setAttribute('aria-expanded','false');
  function updatePreview() {
    if (preview.hidden) return;
    preview.replaceChildren();
    renderNewsBody(preview,body.value,body.dataset.format);
  }
  toggle.addEventListener('click',()=>{
    preview.hidden = !preview.hidden;
    toggle.setAttribute('aria-expanded',String(!preview.hidden));
    updatePreview();
  });
  body.addEventListener('input',updatePreview);
  toolbar.append(toggle);
  body.before(toolbar);
  body.after(preview);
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
function edit(x){
  editing=x;dirty=false;form.replaceChildren();
  const noun=tab==='admins'?'관리자':'항목';
  document.getElementById('editor-title').textContent=titles[tab]+' · '+(x?noun+' 수정':noun+' 추가');
  form.append(node('p','* 표시는 필수 입력입니다.','note'));
  if(tab==='admins')adminEditor(x);
  if(tab==='news'){field('title','제목','text',x?.title,true,200);field('summary','목록 요약','textarea',x?.summary,true,300);newsEditor(x);const dt=x?.publishedAt?.toDate?.()||new Date();const local=new Date(dt.getTime()-dt.getTimezoneOffset()*60000).toISOString().slice(0,16);field('publishedAt','게시일','datetime-local',local);}
  if(tab==='certificates'){field('certifiedAt','인증 연월','month',x?.certifiedAt?.slice(0,7));field('title','인증서명','text',x?.title,true,200);field('order','표시 순서','number',x?.order??records.length).step='1';}
  if(tab==='news'){const file=field('image','대표 이미지','file','',false);file.accept='image/jpeg,image/png,image/webp';const guide=node('p','권장 크기 1600 × 900px (16:9). '+'JPG, PNG, WebP · 원본 20MB 이하. 저장 시 긴 변 최대 1600px, 1MB 미만의 WebP로 변환합니다.','note');guide.id='image-guide';file.setAttribute('aria-describedby',guide.id);form.append(guide);field('imageAlt','이미지 설명','text',x?.imageAlt,false,300);const prev=node('div',undefined,'img-preview');prev.setAttribute('aria-live','polite');let objectUrl=null;const show=(src,alt)=>{prev.replaceChildren();if(!src)return;const im=node('img');im.src=src;im.alt=alt;im.addEventListener('error',()=>{prev.replaceChildren(node('p','이미지를 불러올 수 없습니다.','note'));});prev.append(im);};
    if(x?.imageUrl){show(safeImage(x.imageUrl),'현재 등록된 이미지');const a=node('a','현재 이미지 새 창에서 보기','note');a.href=safeImage(x.imageUrl);a.target='_blank';a.rel='noopener noreferrer';prev.append(a);}
    file.addEventListener('change',()=>{if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=file.files[0]?URL.createObjectURL(file.files[0]):null;if(objectUrl)show(objectUrl,'선택한 이미지 미리보기');else if(x?.imageUrl)show(safeImage(x.imageUrl),'현재 등록된 이미지');else prev.replaceChildren();});
    form.append(prev);}
  if(tab==='progress'){field('startDate','시작일','month',x?.startDate||x?.sortKey||'');field('endDate','종료일','month',x?.endDate||'',false);form.append(node('p','종료일을 비워 두면 시작일만 표시됩니다. 목록은 시작일 순서로 정렬됩니다.','note'));field('text','내용','textarea',x?.text);options(field('type','구분','select'),[['plan','미완료'],['done','완료']],x?.type||'done');}
  else if(tab!=='admins')field('published','공개 사이트에 게시','checkbox',x?.published??false,false);
  const actions=node('div',undefined,'form-actions');const save=node('button',tab==='admins'&&!x?'관리자 추가':'저장','btn btn-primary');save.type='submit';actions.append(save);
  if(tab!=='admins'&&!x?.published){const pub=node('button','저장 후 게시','btn btn-line');pub.type='button';pub.addEventListener('click',()=>{form.elements.published.checked=true;form.requestSubmit();});actions.append(pub);}
  actions.append(actionButton('취소','btn-line',()=>closeEditor()));actions.querySelector('.btn-sm')?.classList.remove('btn-sm');
  form.append(actions);render();
}
export async function convertImage(file){if(file.size>20*1024*1024)throw Error('20MB 이하의 이미지를 선택해 주세요.');if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('JPG, PNG, WebP만 업로드할 수 있습니다.');const bitmap=await createImageBitmap(file);const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();for(const q of [.86,.76,.64,.5,.35]){const blob=await new Promise(r=>canvas.toBlob(r,'image/webp',q));if(!blob||blob.type!=='image/webp')throw Error('이 브라우저에서는 WebP 변환을 지원하지 않습니다.');if(blob.size<1024*1024)return blob;}throw Error('변환 후 1MB 미만이 되지 않았습니다. 더 작은 이미지를 선택해 주세요.');}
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
    const data={};let uploaded=null;for(const key of selected==='news'?['title','summary','body']:selected==='certificates'?['title','certifiedAt']:['startDate','endDate','text','type'])data[key]=String(values.get(key)||'').trim();data.published=values.has('published');if(selected==='news'){data.bodyFormat=form.elements.body.dataset.format;data.publishedAt=Timestamp.fromDate(new Date(values.get('publishedAt')));}if(selected==='certificates'){data.order=Number(values.get('order'));data.dateExample=false;}if(selected==='progress'){data.date=periodText(data);data.sortKey=data.startDate;if(previous?.order!=null)data.order=previous.order;}if(selected==='certificates'){data.imageUrl=previous?.imageUrl||'';data.imageAlt=previous?.imageAlt||'';}if(selected==='news'){data.imageUrl=previous?.imageUrl||'';data.imageAlt=String(values.get('imageAlt')||'').trim();const file=values.get('image');if(file?.size){if(!data.imageAlt)throw Error('이미지 설명을 입력해 주세요.');const blob=await convertImage(file);uploaded=ref(storage,selected+'/'+crypto.randomUUID()+'.webp');await uploadBytes(uploaded,blob,{contentType:'image/webp'});data.imageUrl=await getDownloadURL(uploaded);}}try{if(previous?.originalKey)await setDoc(selected==='progress'?progressSettings():originalSettings(),{[previous.originalKey]:data},{merge:true});else if(previous)await setDoc(doc(db,selected,previous.id),data);else await addDoc(collection(db,selected),data);}catch(error){if(uploaded)await deleteObject(uploaded).catch(()=>{});throw error;}if(uploaded&&previous?.imageUrl)await deleteObject(ref(storage,previous.imageUrl)).catch(()=>{});
  },selected==='admins'?(previous?'관리자 정보를 저장했습니다.':'관리자를 추가했습니다.'):undefined);
  if(ok)closeEditor(true);
});

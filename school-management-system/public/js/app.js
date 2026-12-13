const $ = s => document.querySelector(s);
const state = { students: [], payments: [], settings: {}, page: "dashboard", scanner: null, editing: null };
const titles = { dashboard:"لوحة التحكم", students:"إدارة الطلاب", payments:"الرسوم والمدفوعات", cards:"بطاقات الطلاب", scanner:"ماسح QR", settings:"الإعدادات والنسخ الاحتياطي" };
const money = n => `${Number(n||0).toLocaleString("ar")} ${state.settings.currency || "جنيه"}`;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url, options={}) {
  const res = await fetch(url, {
    ...options,
    credentials: "same-origin",
    headers: { "Content-Type":"application/json", ...(options.headers||{}) }
  });
  const data = await res.json().catch(()=>({}));
  // A 401 from /api/login means the credentials were rejected, not that a
  // previously authenticated session expired. Preserve the server message.
  if (res.status === 401 && url !== "/api/login") {
    showLogin();
    throw new Error("انتهت الجلسة، سجل الدخول مجدداً.");
  }
  if (!res.ok) throw new Error(data.error || "حدث خطأ.");
  return data;
}
function toast(msg) { const el=$("#toast"); el.textContent=msg; el.classList.add("show"); setTimeout(()=>el.classList.remove("show"),2600); }
function showLogin(){ $("#appView").classList.add("hidden"); $("#loginView").classList.remove("hidden"); }
function showApp(){ $("#loginView").classList.add("hidden"); $("#appView").classList.remove("hidden"); }
async function init(){
  $("#today").textContent = new Date().toLocaleDateString("ar");
  $("#loginForm").addEventListener("submit", async e=>{
    e.preventDefault(); $("#loginError").textContent="";
    try { await api("/api/login",{method:"POST",body:JSON.stringify({username:$("#username").value,password:$("#password").value})}); $("#password").value=""; await startApp(); }
    catch(err){ $("#loginError").textContent=err.message; }
  });
  $("#logoutBtn").onclick=async()=>{ await api("/api/logout",{method:"POST"}); showLogin(); };
  $("#menuBtn").onclick=()=>$(".sidebar").classList.toggle("open");
  $("#closeModal").onclick=closeModal;
  document.querySelectorAll(".nav").forEach(b=>b.onclick=()=>navigate(b.dataset.page));
  try { const s=await api("/api/session"); if(s.authenticated) await startApp(); } catch {}
}
async function startApp(){ showApp(); await refreshAll(); navigate("dashboard"); }
async function refreshAll(){
  const [students,payments,settings]=await Promise.all([api("/api/students"),api("/api/payments"),api("/api/settings")]);
  state.students=students; state.payments=payments; state.settings=settings;
  $("#sideSchool").textContent=settings.schoolName;
  renderDashboard(); renderStudents(); renderPayments(); renderCards(); renderSettings();
}
function navigate(page){
  state.page=page;
  document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));
  $(`#${page}Page`).classList.remove("hidden");
  document.querySelectorAll(".nav").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
  $("#pageTitle").textContent=titles[page]; $(".sidebar").classList.remove("open");
  if(page==="scanner") renderScanner();
}
function renderDashboard(){
  const total=state.students.reduce((s,x)=>s+Number(x.fees||0),0), paid=state.payments.reduce((s,x)=>s+Number(x.amount||0),0), remain=Math.max(0,total-paid), pct=total?Math.min(100,Math.round(paid/total*100)):0;
  $("#dashboardPage").innerHTML=`<div class="page-head"><div><h2>ملخص المدرسة</h2><p class="muted">نظرة عامة على الطلاب والرسوم</p></div><button class="primary" onclick="openStudentForm()">＋ تسجيل طالب</button></div>
  <div class="stats"><div class="stat"><span>إجمالي الطلاب</span><strong>${state.students.length}</strong></div><div class="stat"><span>إجمالي الرسوم</span><strong>${money(total)}</strong></div><div class="stat"><span>المبالغ المحصلة</span><strong>${money(paid)}</strong></div><div class="stat"><span>المتبقي</span><strong>${money(remain)}</strong></div></div>
  <div class="panel"><h3>نسبة تحصيل الرسوم</h3><div class="progress"><i style="width:${pct}%"></i></div><p><b>${pct}%</b> تم تحصيله من إجمالي الرسوم</p></div>
  <div class="panel"><h3>آخر المدفوعات</h3>${state.payments.length?`<div class="table-wrap"><table><thead><tr><th>الطالب</th><th>المبلغ</th><th>التاريخ</th></tr></thead><tbody>${state.payments.slice(-5).reverse().map(p=>`<tr><td>${esc(p.studentName)}</td><td>${money(p.amount)}</td><td>${new Date(p.date).toLocaleDateString("ar")}</td></tr>`).join("")}</tbody></table></div>`:'<div class="empty">لا توجد مدفوعات بعد.</div>'}</div>`;
}
function renderStudents(){
 $("#studentsPage").innerHTML=`<div class="page-head"><div><h2>الطلاب</h2><p class="muted">إدارة ملفات الطلاب وبياناتهم</p></div><button class="primary" onclick="openStudentForm()">＋ إضافة طالب</button></div>
 <div class="toolbar"><input id="studentSearch" placeholder="ابحث بالاسم أو الرقم أو الصف..." oninput="filterStudents()"><button class="secondary" onclick="loadStudents()">تحديث</button></div><div id="studentsTable"></div>`;
 filterStudents();
}
function filterStudents(){
 const q=($("#studentSearch")?.value||"").toLowerCase();
 const list=state.students.filter(s=>[s.name,s.studentNumber,s.grade,s.className,s.phone].some(v=>String(v||"").toLowerCase().includes(q)));
 $("#studentsTable").innerHTML=list.length?`<div class="table-wrap"><table><thead><tr><th>رقم الطالب</th><th>الاسم</th><th>الصف</th><th>الهاتف</th><th>الرسوم</th><th>الإجراءات</th></tr></thead><tbody>${list.map(s=>`<tr><td>${esc(s.studentNumber)}</td><td>${esc(s.name)}</td><td>${esc(s.grade)} ${esc(s.className)}</td><td>${esc(s.phone)}</td><td>${money(s.fees)}</td><td><div class="actions"><button onclick="viewStudent('${s.id}')">عرض</button><button onclick="openStudentForm('${s.id}')">تعديل</button><button onclick="deleteStudent('${s.id}')">حذف</button></div></td></tr>`).join("")}</tbody></table></div>`:'<div class="empty">لا توجد نتائج.</div>';
}
async function loadStudents(){state.students=await api("/api/students");renderStudents();toast("تم تحديث القائمة.");}
function openModal(title,html){$("#modalTitle").textContent=title;$("#modalBody").innerHTML=html;$("#modal").classList.remove("hidden");}
function closeModal(){$("#modal").classList.add("hidden");}
function openStudentForm(studentId){
 const s=state.students.find(x=>x.id===studentId)||{};
 state.editing=studentId||null;
 openModal(studentId?"تعديل بيانات الطالب":"تسجيل طالب جديد",`<form id="studentForm"><div class="form-grid">
 ${field("رقم الطالب","studentNumber",s.studentNumber||"","required")}
 ${field("اسم الطالب","name",s.name||"","required")}
 ${field("الصف الدراسي","grade",s.grade||"","required")}
 ${field("الفصل / الشعبة","className",s.className||"")}
 ${field("رقم الهاتف","phone",s.phone||"")}
 ${field("ولي الأمر","guardian",s.guardian||"")}
 ${field("العنوان","address",s.address||"")}
 ${field("الرسوم الكلية","fees",s.fees??state.settings.defaultFees,"number")}
 <label class="field wide">ملاحظات<textarea name="notes">${esc(s.notes||"")}</textarea></label></div><div class="modal-actions"><button class="primary">حفظ البيانات</button><button type="button" class="soft" onclick="closeModal()">إلغاء</button></div></form>`);
 $("#studentForm").onsubmit=async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target));data.fees=Number(data.fees||0);try{await api(studentId?`/api/students/${studentId}`:"/api/students",{method:studentId?"PUT":"POST",body:JSON.stringify(data)});closeModal();await refreshAll();navigate("students");toast("تم حفظ بيانات الطالب.");}catch(err){toast(err.message);}};
}
function field(label,name,value="",type="text"){return `<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${type==="required"?"required":""} ${type==="number"?'min="0"':''}></label>`;}
async function deleteStudent(id){if(!confirm("حذف الطالب؟ لن تُحذف مدفوعاته تلقائياً."))return;try{await api(`/api/students/${id}`,{method:"DELETE"});await refreshAll();toast("تم حذف الطالب.");}catch(e){toast(e.message);}}
async function viewStudent(id){
 try{const s=await api(`/api/students/${id}`);openModal("ملف الطالب",`<div class="form-grid"><p><b>الاسم:</b> ${esc(s.name)}</p><p><b>الرقم:</b> ${esc(s.studentNumber)}</p><p><b>الصف:</b> ${esc(s.grade)} ${esc(s.className)}</p><p><b>الهاتف:</b> ${esc(s.phone)}</p><p><b>ولي الأمر:</b> ${esc(s.guardian)}</p><p><b>الرسوم:</b> ${money(s.fees)}</p><p><b>المدفوع:</b> ${money(s.paid)}</p><p><b>المتبقي:</b> ${money(s.remaining)}</p></div><div class="progress"><i style="width:${s.paidPercent}%"></i></div><p>نسبة السداد: ${s.paidPercent}%</p><button class="primary" onclick="closeModal();navigate('cards');setTimeout(()=>selectCard('${s.id}'),50)">بطاقة الطالب</button>`);}catch(e){toast(e.message);}
}
function renderPayments(){
 $("#paymentsPage").innerHTML=`<div class="page-head"><div><h2>الرسوم والمدفوعات</h2><p class="muted">تسجيل ومراجعة إيصالات الدفع</p></div><button class="primary" onclick="openPaymentForm()">＋ تسجيل دفعة</button></div>
 <div class="table-wrap"><table><thead><tr><th>الطالب</th><th>المبلغ</th><th>طريقة الدفع</th><th>التاريخ</th><th>الإجراء</th></tr></thead><tbody>${state.payments.length?state.payments.slice().reverse().map(p=>`<tr><td>${esc(p.studentName)}</td><td>${money(p.amount)}</td><td>${esc(p.method)}</td><td>${new Date(p.date).toLocaleString("ar")}</td><td><button class="danger" onclick="deletePayment('${p.id}')">حذف</button></td></tr>`).join(""):'<tr><td colspan="5" class="empty">لا توجد مدفوعات.</td></tr>'}</tbody></table></div>`;
}
function openPaymentForm(){
 if(!state.students.length){toast("أضف طالباً أولاً.");return;}
 openModal("تسجيل دفعة",`<form id="paymentForm"><label class="field">الطالب<select name="studentId" required>${state.students.map(s=>`<option value="${s.id}">${esc(s.name)} — ${esc(s.studentNumber)}</option>`).join("")}</select></label>${field("المبلغ","amount","","number")}<label class="field">طريقة الدفع<select name="method"><option>نقداً</option><option>تحويل بنكي</option><option>أخرى</option></select></label><label class="field">ملاحظة<input name="note"></label><div class="modal-actions"><button class="primary">حفظ الدفعة</button></div></form>`);
 $("#paymentForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.amount=Number(d.amount);try{await api("/api/payments",{method:"POST",body:JSON.stringify(d)});closeModal();await refreshAll();toast("تم تسجيل الدفعة.");}catch(err){toast(err.message);}};
}
async function deletePayment(id){if(!confirm("حذف عملية الدفع؟"))return;try{await api(`/api/payments/${id}`,{method:"DELETE"});await refreshAll();toast("تم حذف العملية.");}catch(e){toast(e.message);}}
function renderCards(){
 $("#cardsPage").innerHTML=`<div class="page-head"><div><h2>بطاقات الطلاب</h2><p class="muted">اختر طالباً لإنشاء بطاقته وطباعتها</p></div><button class="secondary no-print" onclick="window.print()">طباعة البطاقة</button></div>
 <div class="toolbar no-print"><select id="cardStudent" onchange="selectCard(this.value)"><option value="">اختر الطالب</option>${state.students.map(s=>`<option value="${s.id}">${esc(s.name)} — ${esc(s.studentNumber)}</option>`).join("")}</select></div><div id="cardPreview"><div class="empty">اختر طالباً لعرض البطاقة.</div></div>`;
}
function selectCard(id){
 const s=state.students.find(x=>x.id===id);if(!s)return;
 $("#cardStudent").value=id;
 $("#cardPreview").innerHTML=`<div class="student-card" id="printCard"><div class="card-top"><div><b>${esc(state.settings.schoolName)}</b><div>بطاقة تعريف الطالب</div></div><small>${esc(state.settings.academicYear)}</small></div><div class="card-body"><div class="avatar">♙</div><div><h3>${esc(s.name)}</h3><div>رقم الطالب: ${esc(s.studentNumber)}</div><div>الصف: ${esc(s.grade)} ${esc(s.className)}</div><div>الهاتف: ${esc(s.phone||"—")}</div></div><div class="qr" id="studentQr"></div></div><div class="card-foot">هذه البطاقة تخص الطالب المسجل لدى ${esc(state.settings.schoolName)}.</div></div>`;
 const qrPayload=location.origin+"/?student="+encodeURIComponent(s.id);
 new QRCode($("#studentQr"),{text:qrPayload,width:88,height:88,correctLevel:QRCode.CorrectLevel.M});
}
function renderScanner(){
 $("#scannerPage").innerHTML=`<div class="page-head"><div><h2>ماسح QR</h2><p class="muted">امسح رمز بطاقة الطالب لعرض ملفه</p></div></div><div class="scanner-box"><div id="reader"></div><p class="muted">اسمح للمتصفح باستخدام الكاميرا. يتطلب HTTPS موثوقاً عند الدخول من الهاتف.</p><div id="scanResult"></div></div>`;
 if(!window.Html5Qrcode){$("#reader").textContent="تعذر تحميل مكتبة قارئ QR. تحقق من الاتصال أو أضف المكتبة محلياً.";return;}
 state.scanner=new Html5Qrcode("reader");
 state.scanner.start({facingMode:"environment"},{fps:10,qrbox:{width:230,height:230}},async decoded=>{
   try{await state.scanner.stop();const url=new URL(decoded);const sid=url.searchParams.get("student")||decoded;const s=await api(`/api/students/${encodeURIComponent(sid)}`);$("#scanResult").innerHTML=`<div class="result-box"><h3>${esc(s.name)}</h3><p>رقم الطالب: ${esc(s.studentNumber)}</p><p>الصف: ${esc(s.grade)} ${esc(s.className)}</p><p>الرسوم: ${money(s.fees)}</p><p>المدفوع: ${money(s.paid)}</p><p>المتبقي: ${money(s.remaining)}</p><p>نسبة السداد: ${s.paidPercent}%</p><button class="secondary" onclick="restartScanner()">مسح بطاقة أخرى</button></div>`;}
   catch(e){$("#scanResult").innerHTML=`<p class="error">${esc(e.message||"رمز غير معروف")}</p><button onclick="restartScanner()">حاول مجدداً</button>`;}
 },()=>{}).catch(err=>{$("#reader").innerHTML=`<p class="error">تعذر تشغيل الكاميرا: ${esc(err)}. تحقق من صلاحية الكاميرا واتصال HTTPS.</p>`;});
}
async function restartScanner(){if(state.scanner){try{await state.scanner.stop();}catch{}}renderScanner();}
function renderSettings(){
 $("#settingsPage").innerHTML=`<div class="page-head"><div><h2>الإعدادات والنسخ الاحتياطي</h2><p class="muted">بيانات المدرسة وحماية ملفاتها</p></div></div><div class="panel"><h3>بيانات المدرسة</h3><form id="settingsForm" class="form-grid">${field("اسم المدرسة","schoolName",state.settings.schoolName)}${field("العام الدراسي","academicYear",state.settings.academicYear)}${field("العملة","currency",state.settings.currency)}${field("الرسوم الافتراضية للطالب الجديد","defaultFees",state.settings.defaultFees,"number")}<div class="wide"><button class="primary">حفظ الإعدادات</button></div></form></div><div class="panel"><h3>النسخ الاحتياطي</h3><p class="muted">احتفظ بنسخة من البيانات في مكان آمن بصورة دورية.</p><div class="setting-actions"><button class="primary" onclick="downloadBackup()">تنزيل نسخة JSON</button><label class="secondary">استعادة نسخة JSON<input type="file" accept=".json,application/json" hidden onchange="restoreBackup(this.files[0])"></label></div></div>`;
 $("#settingsForm").onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.defaultFees=Number(d.defaultFees||0);try{state.settings=await api("/api/settings",{method:"PUT",body:JSON.stringify(d)});await refreshAll();toast("تم حفظ الإعدادات.");}catch(err){toast(err.message);}};
}
async function downloadBackup(){const r=await fetch("/api/backup");if(!r.ok){toast("تعذر تنزيل النسخة.");return;}const blob=await r.blob(),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="school-backup.json";a.click();URL.revokeObjectURL(a.href);}
async function restoreBackup(file){if(!file)return;if(!confirm("استعادة النسخة ستستبدل البيانات الحالية. هل تريد المتابعة؟"))return;try{const data=JSON.parse(await file.text());await api("/api/restore",{method:"POST",body:JSON.stringify(data)});await refreshAll();toast("تمت استعادة النسخة.");}catch(e){toast(e.message||"ملف غير صالح.");}}
window.openStudentForm=openStudentForm;window.filterStudents=filterStudents;window.loadStudents=loadStudents;window.viewStudent=viewStudent;window.deleteStudent=deleteStudent;window.openPaymentForm=openPaymentForm;window.deletePayment=deletePayment;window.selectCard=selectCard;window.restartScanner=restartScanner;window.downloadBackup=downloadBackup;window.restoreBackup=restoreBackup;window.closeModal=closeModal;
init();
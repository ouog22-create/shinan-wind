import {db,doc,getDoc} from './firebase.js';

const originalCertificatesData = {};  // 코드에 박힌 기본 인증서 없음: 모든 인증서는 관리자에서 등록한다

export function formatCertificateDate(value) {
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(value || '');
  return match ? `${match[1].slice(-2)}년 ${Number(match[2])}월` : '';
}

export const originalSettings = () => doc(db,'settings','originalCertificates');

export async function originalCertificates() {
  const settings = await getDoc(originalSettings());
  const visibility = settings.exists() ? settings.data() : {};
  return Object.entries(originalCertificatesData)
    .filter(([key]) => visibility[key] !== false)
    .map(([key,entry],order) => {
      const saved = typeof visibility[key]==='object' ? visibility[key] : {};
      const current = saved.dateExample ? {...saved,...entry,dateExample:false} : saved;
      return {id:'original-'+key,originalKey:key,order,published:true,...entry,dateExample:false,...current};
    });
}

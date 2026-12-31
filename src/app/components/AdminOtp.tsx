import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/apiClient';

type Result = {enabled:boolean;changed?:boolean} | {challenge:string;masked:string};

export function AdminOtp({admin}:{admin:boolean}){
  const title=admin?'OTP email Admin':'Email pemulihan';
  const [open,setOpen]=useState(false);
  const [enabled,setEnabled]=useState<boolean>();
  const [pending,setPending]=useState<{challenge:string;masked:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');

  async function request(form?:FormData){
    setBusy(true);
    setError('');
    try{
      const result=await api.post<Result>('/api/auth/admin-otp',form?{
        action:enabled?'disable':'enable',
        currentPassword:form.get('password'),
        ...(!enabled?{email:form.get('email')}:{}),
        ...(pending?{challenge:pending.challenge,code:form.get('code')}:{})
      }:{action:'status'});
      if('challenge' in result)setPending(result);
      else if(result.changed)window.location.reload();
      else setEnabled(result.enabled);
    }catch(e){
      setError(e instanceof Error?e.message:'Verifikasi gagal.');
    }finally{setBusy(false);}
  }

  const field='block w-full mt-1 border rounded-lg p-2';
  return <>
    <button className="w-full rounded-xl py-2 text-xs font-semibold border" onClick={()=>{
      setOpen(true);setEnabled(undefined);setPending(undefined);void request();
    }}>{title}</button>
    {open && createPortal(<div className="fixed inset-0 z-[100] bg-black/50 grid place-items-center p-4">
      <form role="dialog" aria-modal="true" aria-label={title} className="max-w-sm bg-white rounded-2xl p-6 space-y-4 text-sm text-gray-800 max-h-full overflow-auto"
        onSubmit={e=>{e.preventDefault();void request(new FormData(e.currentTarget));}}>
        <h2 className="font-bold text-lg">{title}</h2>
        {enabled!==undefined && <>
          <p>{!admin?(enabled?'Email pemulihan terverifikasi. Untuk melepas alamat, konfirmasi lewat email tersebut.':'Verifikasi email agar Anda dapat membuka akses lebih awal saat login dibatasi.'):enabled?'OTP aktif. Konfirmasi penonaktifan melalui email terdaftar.':'Saat OTP aktif, masuk dengan kata sandi dan kode email. SSO tidak tersedia untuk akun ini.'}</p>
          {admin && <p className="text-amber-800">Perubahan ini akan mengakhiri semua sesi staf gereja ini, termasuk sesi Anda.</p>}
          {!enabled && <label className="block">Email Anda<input className={field} type="email" name="email" required readOnly={!!pending}/></label>}
          <label className="block">Kata sandi saat ini<input className={field} type="password" name="password" autoComplete="current-password" required readOnly={!!pending}/></label>
          {pending && <label className="block">Kode untuk {pending.masked}<input autoFocus className={field} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6}/></label>}
          <button disabled={busy} className="bg-blue-900 text-white rounded-lg p-3 w-full">{pending?(admin?(enabled?'Nonaktifkan OTP':'Aktifkan OTP'):(enabled?'Lepas email':'Verifikasi email')):'Kirim kode'}</button>
        </>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button disabled={busy} type="button" onClick={()=>setOpen(false)}>{busy?'Memproses…':'Tutup'}</button>
      </form>
    </div>,document.body)}
  </>;
}

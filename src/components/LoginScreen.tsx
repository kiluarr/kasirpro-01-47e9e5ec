import React, { useState } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase.ts';
import { Store, LogIn, AlertCircle, Mail, Lock, UserPlus, ShieldAlert, Database, Settings, Key, Globe, Check, RefreshCw, Eye, EyeOff } from 'lucide-react';

interface LoginScreenProps {
  onLoginSuccess: (user: any) => void;
  theme: 'light' | 'dark';
  isRecoveryMode?: boolean;
  onRecoveryComplete?: () => void;
}

export default function LoginScreen({ onLoginSuccess, theme, isRecoveryMode = false, onRecoveryComplete }: LoginScreenProps) {
  const [isSignUp, setIsSignUp] = useState(false);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const isLight = theme === 'light';

  const handleGoogleSignIn = async () => {
    if (!isSupabaseConfigured) {
      setError('Supabase belum dikonfigurasi. Silakan isi VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { error: err } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin
        }
      });
      if (err) throw err;
    } catch (err: any) {
      console.error('OAuth error:', err);
      setError(err.message || 'Gagal memulai login dengan Google.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setError('Supabase belum dikonfigurasi. Silakan isi VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY.');
      return;
    }
    if (!email || !password) {
      setError('Email dan Password wajib diisi.');
      return;
    }
    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      if (isSignUp) {
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
        });
        if (err) throw err;
        
        if (data.user && data.session) {
          onLoginSuccess(data.user);
        } else {
          setSuccessMsg('Pendaftaran berhasil! Silakan periksa kotak masuk email Anda untuk verifikasi.');
        }
      } else {
        const { data, error: err } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (err) throw err;
        if (data.user) {
          onLoginSuccess(data.user);
        }
      }
    } catch (err: any) {
      console.error('Email auth error:', err);
      let errMsg = err.message || 'Gagal melakukan autentikasi email.';
      if (err.message && (
        err.message.toLowerCase().includes('invalid credential') || 
        err.message.toLowerCase().includes('invalid login credentials')
      )) {
        errMsg = 'Anda belum memiliki akun atau kata sandi yang Anda masukkan salah.';
      } else if (err.message && (
        err.message.toLowerCase().includes('failed to fetch') ||
        err.message.toLowerCase().includes('network')
      )) {
        errMsg = 'Gagal terhubung ke server. Periksa koneksi internet Anda dan coba lagi.';
      }
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setError('Supabase belum dikonfigurasi. Silakan isi VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY.');
      return;
    }
    if (!email) {
      setError('Email wajib diisi.');
      return;
    }
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin,
      });
      if (err) throw err;
      setSuccessMsg('Link pemulihan kata sandi telah dikirim ke email Anda. Silakan periksa kotak masuk!');
    } catch (err: any) {
      console.error('Reset password error:', err);
      setError(err.message || 'Gagal mengirim link pemulihan kata sandi.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword) {
      setError('Kata sandi baru wajib diisi.');
      return;
    }
    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const { error: err } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (err) throw err;
      setSuccessMsg('Kata sandi Anda berhasil diperbarui! Mengalihkan ke aplikasi...');
      setTimeout(() => {
        if (onRecoveryComplete) onRecoveryComplete();
      }, 2500);
    } catch (err: any) {
      console.error('Update password error:', err);
      setError(err.message || 'Gagal memperbarui kata sandi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`min-h-screen flex flex-col items-center justify-center p-6 transition-colors duration-300 ${
      isLight ? 'bg-slate-50 text-slate-900' : 'bg-slate-950 text-slate-100'
    }`}>
      <div className={`max-w-md w-full rounded-3xl p-8 shadow-2xl border transition-all ${
        isLight 
          ? 'bg-white border-slate-200/60 shadow-slate-100' 
          : 'bg-slate-900 border-slate-850 shadow-slate-950/50'
      }`}>
        {/* Brand Header */}
        <div className="text-center space-y-4 mb-6">
          <div className="inline-flex p-4 bg-emerald-500 text-white rounded-[2rem] shadow-lg shadow-emerald-500/20">
            <Store className="w-10 h-10" />
          </div>
          <div className="space-y-1">
            <h1 className="text-3xl font-black tracking-tight uppercase">
              {isRecoveryMode ? 'Atur Ulang Sandi' : isForgotPassword ? 'Pulihkan Akun' : 'KasirPro Supabase'}
            </h1>
            <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              {isRecoveryMode 
                ? 'Buat kata sandi baru yang aman untuk akun Anda' 
                : isForgotPassword 
                  ? 'Masukkan email untuk menerima tautan reset kata sandi' 
                  : 'Sistem POS Cloud Handal Berbasis Supabase Client-Side'}
            </p>
          </div>
        </div>

        {/* Missing Config Banner */}
        {!isSupabaseConfigured && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 text-xs space-y-2">
            <div className="flex items-center gap-2 font-black">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>SINKRONISASI SUPABASE BELUM AKTIF</span>
            </div>
            <p className="leading-relaxed">
              Silakan tambahkan variabel berikut pada panel <strong>Settings & Secrets</strong> di kanan atas AI Studio:
            </p>
            <ul className="list-mono list-inside font-mono bg-slate-950/40 p-2 rounded text-[10px] space-y-0.5">
              <li>• VITE_SUPABASE_URL</li>
              <li>• VITE_SUPABASE_ANON_KEY</li>
            </ul>
            <p className="text-[10px]">Aplikasi sementara menggunakan mode penyimpanan lokal offline.</p>
          </div>
        )}

        {/* Developer & App Info Box */}
        <div className={`p-4 rounded-2xl mb-6 text-xs space-y-2 border ${
          isLight 
            ? 'bg-slate-50 border-slate-150 text-slate-600' 
            : 'bg-slate-950/40 border-slate-800/60 text-slate-400'
        }`}>
          <div className="flex justify-between items-center pb-1.5 border-b border-slate-200/50 dark:border-slate-800/50">
            <span className="font-extrabold text-[10px] uppercase tracking-wider text-emerald-500">Informasi Sistem</span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-500 text-[9px] font-black tracking-wide uppercase">Active</span>
          </div>
          <div className="space-y-1 text-[11px]">
            <p className="flex justify-between">
              <span className="opacity-75">Dikembangkan oleh:</span>
              <span className="font-bold text-slate-700 dark:text-slate-300">Ahmad sobirin</span>
            </p>
            <p className="flex justify-between">
              <span className="opacity-75">Versi:</span>
              <span className="font-mono font-bold text-slate-700 dark:text-slate-300">1.0.0</span>
            </p>
            <p className="text-[10px] text-center pt-2 opacity-50 font-medium">
              © 2026 KasirPro. All Rights Reserved.
            </p>
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 text-xs flex items-start gap-2.5 mb-6">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Success Alert */}
        {successMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-xs flex items-start gap-2.5 mb-6">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Conditional Forms rendering based on auth state */}
        {isRecoveryMode ? (
          /* 1. RESET PASSWORD / RECOVERY FORM */
          <form onSubmit={handleUpdatePassword} className="space-y-4 mb-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">Kata Sandi Baru</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  disabled={loading}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Masukkan kata sandi baru"
                  className={`w-full pl-10 pr-11 py-3 rounded-xl text-xs font-medium border focus:outline-none focus:ring-2 focus:ring-emerald-500/30 transition-all ${
                    isLight 
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-slate-400' 
                      : 'bg-slate-950 border-slate-800 text-white focus:border-slate-600'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  aria-label={showNewPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-emerald-500 focus:outline-none"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl font-bold text-xs bg-emerald-500 hover:bg-emerald-600 text-white transition-all duration-150 active:scale-95 flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/10 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  <span>SIMPAN KATA SANDI BARU</span>
                </>
              )}
            </button>
          </form>
        ) : isForgotPassword ? (
          /* 2. FORGOT PASSWORD REQUEST FORM */
          <form onSubmit={handleForgotPassword} className="space-y-4 mb-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">Alamat Email Terdaftar</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400">
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  type="email"
                  required
                  disabled={loading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@tokoanda.com"
                  className={`w-full pl-10 pr-4 py-3 rounded-xl text-xs font-medium border focus:outline-none focus:ring-2 focus:ring-emerald-500/30 transition-all ${
                    isLight 
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-slate-400' 
                      : 'bg-slate-950 border-slate-800 text-white focus:border-slate-600'
                  }`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl font-bold text-xs bg-emerald-500 hover:bg-emerald-600 text-white transition-all duration-150 active:scale-95 flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/10 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Mail className="w-4 h-4" />
                  <span>KIRIM TAUTAN PEMULIHAN</span>
                </>
              )}
            </button>
          </form>
        ) : (
          /* 3. STANDARD LOGIN / SIGN UP FORM */
          <form onSubmit={handleEmailAuth} className="space-y-4 mb-6">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">Alamat Email</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400">
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  type="email"
                  required
                  disabled={loading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@tokoanda.com"
                  className={`w-full pl-10 pr-4 py-3 rounded-xl text-xs font-medium border focus:outline-none focus:ring-2 focus:ring-emerald-500/30 transition-all ${
                    isLight 
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-slate-400' 
                      : 'bg-slate-950 border-slate-800 text-white focus:border-slate-600'
                  }`}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">Kata Sandi</label>
                {!isSignUp && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsForgotPassword(true);
                      setError(null);
                      setSuccessMsg(null);
                    }}
                    className="text-[11px] font-bold text-emerald-500 hover:underline cursor-pointer focus:outline-none"
                  >
                    Lupa kata sandi?
                  </button>
                )}
              </div>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  disabled={loading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`w-full pl-10 pr-11 py-3 rounded-xl text-xs font-medium border focus:outline-none focus:ring-2 focus:ring-emerald-500/30 transition-all ${
                    isLight 
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-slate-400' 
                      : 'bg-slate-950 border-slate-800 text-white focus:border-slate-600'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-emerald-500 focus:outline-none"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl font-bold text-xs bg-emerald-500 hover:bg-emerald-600 text-white transition-all duration-150 active:scale-95 flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/10 cursor-pointer"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : isSignUp ? (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>DAFTAR AKUN BARU</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>MASUK SEKARANG</span>
                </>
              )}
            </button>

          </form>
        )}

        {/* Toggle Sign Up / Sign In or Back to Login */}
        <div className="text-center mb-6">
          {isForgotPassword ? (
            <button
              type="button"
              onClick={() => {
                setIsForgotPassword(false);
                setError(null);
                setSuccessMsg(null);
              }}
              className="text-xs font-bold text-emerald-500 hover:underline cursor-pointer"
            >
              Kembali ke Halaman Masuk
            </button>
          ) : !isRecoveryMode ? (
            <button
              type="button"
              onClick={() => {
                setIsSignUp(!isSignUp);
                setError(null);
                setSuccessMsg(null);
              }}
              className="text-xs font-bold text-emerald-500 hover:underline cursor-pointer"
            >
              {isSignUp ? 'Sudah punya akun? Masuk di sini' : 'Belum punya akun? Daftar gratis'}
            </button>
          ) : null}
        </div>





        <p className={`text-center text-[10px] tracking-wide font-medium mt-6 ${
          isLight ? 'text-slate-400' : 'text-slate-500'
        }`}>
          SINKRONISASI DATABASE AMAN & TERENKRIPSI
        </p>
      </div>
    </div>
  );
}

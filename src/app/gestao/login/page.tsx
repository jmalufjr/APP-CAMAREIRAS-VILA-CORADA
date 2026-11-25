import Image from "next/image";
import { LoginForm } from "@/gestao/components/auth/login-form";
import logo from "@/gestao/assets/brand/vila-corada-logo-vertical-public-source.png";

export const dynamic = "force-dynamic";

export default function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  return searchParams.then(({ error }) => <main className="loginPage">
    <div aria-hidden="true" className="loginAtmosphere"><i/><i/><i/></div>
    <section className="loginCard">
      <header className="loginBrandLockup">
        <Image className="loginLogo" src={logo} alt="Vila Corada" priority unoptimized />
        <div><p>Vila Corada</p><span>Operação da pousada</span></div>
      </header>
      <div className="loginContent">
        <p className="loginKicker">Acesso seguro</p>
        <h1>Acesso</h1>
        {error ? <p className="loginNotice" role="alert"><b>Não foi possível entrar.</b><span>Verifique os dados ou aguarde antes de tentar novamente.</span></p> : null}
        <LoginForm />
      </div>
      <footer className="loginFooter"><span><i/>Sessão protegida</span><small>Acesso individual · expiração automática</small></footer>
    </section>
  </main>);
}

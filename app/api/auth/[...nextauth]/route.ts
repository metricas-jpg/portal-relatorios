import NextAuth, { AuthOptions } from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import { emailPodeEntrar } from '@/lib/acesso';

export const authOptions: AuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      // sempre mostra a escolha de conta: sem isso, o Google entra direto com a conta já aberta no
      // navegador (às vezes um Gmail pessoal), e a pessoa recebe "acesso negado" sem entender por quê
      authorization: { params: { prompt: 'select_account' } },
    }),
  ],
  pages: {
    signIn: '/',
    error: '/',
  },
  callbacks: {
    // Só entra quem está na lista de domínios/e-mails permitidos (ver lib/acesso.ts)
    // Recusado, volta para a página inicial com o e-mail usado, para a pessoa ver que entrou com a conta errada
    async signIn({ user }) {
      if (emailPodeEntrar(user.email)) return true;
      const email = (user.email || '').trim().toLowerCase();
      return email ? `/?erro=AcessoNegado&email=${encodeURIComponent(email)}` : '/?erro=AcessoNegado';
    },
    async redirect({ url, baseUrl }) {
      if (url.startsWith('/')) return `${baseUrl}${url}`;
      else if (new URL(url).origin === baseUrl) return url;
      return baseUrl;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};

const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };
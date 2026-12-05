import { h, render } from 'preact';
import { Invite } from './auth/invite';
import { Login } from './auth/login';
import { Register } from './auth/register';

interface AuthPageContext {
  teamName?: string;
  inviteToken?: string;
}

function readAuthContext(): AuthPageContext {
  const el = document.getElementById('pazo-auth-context');
  try {
    return JSON.parse(el?.textContent || '{}') as AuthPageContext;
  } catch {
    return {};
  }
}

function mountAuthPage() {
  const root = document.getElementById('authRoot');
  if (!root) return;
  const { teamName = '', inviteToken = '' } = readAuthContext();
  switch (root.dataset.authPage) {
    case 'login':
      render(h(Login, { teamName }), root);
      break;
    case 'register':
      render(h(Register, {}), root);
      break;
    case 'invite':
      render(h(Invite, { teamName, inviteToken }), root);
      break;
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountAuthPage);
else mountAuthPage();

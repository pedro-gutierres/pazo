let stripeScriptPromise: Promise<void> | null = null;

export function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  if (!stripeScriptPromise) {
    stripeScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://js.stripe.com/endive/stripe.js';
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        stripeScriptPromise = null;
        reject(new Error('Não foi possível carregar o formulário seguro da Stripe.'));
      };
      document.head.append(script);
    });
  }
  return stripeScriptPromise;
}

export function stripeAppearance() {
  const dark = document.documentElement.classList.contains('dark');
  return {
    theme: dark ? 'night' : 'stripe',
    variables: {
      colorPrimary: dark ? '#34d399' : '#0f172a',
      colorBackground: dark ? '#1f1f1f' : '#ffffff',
      colorText: dark ? '#f5f5f5' : '#111827',
      colorDanger: '#ef4444',
      borderRadius: '10px',
    },
  };
}

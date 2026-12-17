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
        reject(new Error('Não foi possível abrir o formulário do cartão. Tente de novo.'));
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
    // Mesmas cores dos tokens --pz-* (src/styles/tailwind.css).
    variables: {
      colorPrimary: dark ? '#f4f4f5' : '#0b0b0f',
      colorBackground: dark ? '#141416' : '#ffffff',
      colorText: dark ? '#f4f4f5' : '#0b0b0f',
      colorDanger: dark ? '#f5949c' : '#b42334',
      borderRadius: '8px',
    },
  };
}

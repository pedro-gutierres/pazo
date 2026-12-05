import { useState } from 'preact/hooks';
import type { Ref } from 'preact';
import { pub } from '../../shared/public-classes';

type Props = {
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  placeholder?: string;
  inputId: string;
  buttonId: string;
  fieldRef: Ref<HTMLInputElement>;
};

export function Password({ inputId, buttonId, fieldRef, ...inputs }: Props) {
  const [visible, setVisible] = useState(false);
  const kind = visible ? { type: 'text' as const } : { type: 'password' as const };
  return (
    <div class={pub.passwordWrap}>
      <input
        {...inputs}
        id={inputId}
        {...kind}
        autoComplete="off"
        class={pub.password}
        ref={fieldRef}
      />
      <button
        type="button"
        id={buttonId}
        aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
        class={pub.passwordToggle}
        onClick={() => setVisible(!visible)}
      >
        {visible ? 'Ocultar' : 'Mostrar'}
      </button>
    </div>
  );
}

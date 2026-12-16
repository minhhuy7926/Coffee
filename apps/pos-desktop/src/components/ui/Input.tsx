import {
  useId,
  useRef,
  type CompositionEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { AlertCircle } from 'lucide-react';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id?: string;
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  helperText?: string;
  error?: string;
  leadingIcon?: ReactNode;
  trailingAction?: ReactNode;
  onEnterSafe?: (value: string) => void;
}

export function Input({
  id,
  inputRef,
  label,
  helperText,
  error,
  leadingIcon,
  trailingAction,
  required,
  disabled = false,
  className = '',
  onCompositionStart,
  onCompositionEnd,
  onKeyDown,
  onEnterSafe,
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const isComposingRef = useRef(false);

  const describedBy = [
    error ? errorId : null,
    helperText ? helperId : null,
  ]
    .filter(Boolean)
    .join(' ');

  const handleCompositionStart = (event: CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = true;
    onCompositionStart?.(event);
  };

  const handleCompositionEnd = (event: CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = false;
    onCompositionEnd?.(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    const nativeComposing = event.nativeEvent.isComposing;
    const imeKeyCode = event.keyCode === 229;
    if (
      event.key === 'Enter' &&
      !isComposingRef.current &&
      !nativeComposing &&
      !imeKeyCode
    ) {
      onEnterSafe?.(event.currentTarget.value);
    }
  };

  const wrapClasses = [
    'bp-input-wrap',
    error ? 'bp-input-wrap--error' : '',
    disabled ? 'bp-input-wrap--disabled' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="bp-field">
      <label className="bp-field__label" htmlFor={inputId}>
        <span>{label}</span>
        {required && (
          <span className="bp-field__required" aria-hidden="true">
            *
          </span>
        )}
      </label>

      <div className={wrapClasses}>
        {leadingIcon && (
          <span className="bp-input-wrap__icon" aria-hidden="true">
            {leadingIcon}
          </span>
        )}
        <input
          ref={inputRef}
          id={inputId}
          className="bp-input"
          disabled={disabled}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onKeyDown={handleKeyDown}
          {...rest}
        />
        {trailingAction}
      </div>

      {error && (
        <p id={errorId} className="bp-field__error" role="alert">
          <AlertCircle size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {helperText && (
        <p id={helperId} className="bp-field__helper">
          {helperText}
        </p>
      )}
    </div>
  );
}

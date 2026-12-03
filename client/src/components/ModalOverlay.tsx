import { useEffect, useState, type ReactNode } from 'react';

export function ModalOverlay({
  children,
  onClose,
  maxWidthClassName = 'max-w-md',
}: {
  children: ReactNode;
  onClose: () => void;
  maxWidthClassName?: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Stop the page behind from scrolling while the dialog is open (otherwise a
  // swipe on a phone scrolls the page instead of the dialog).
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // The overlay itself scrolls, and the dialog is centred with min-h-full
  // instead of on a fixed-height flex box: a dialog taller than the screen
  // (small phone, on-screen keyboard open) can then be scrolled to its top
  // and its buttons, instead of being clipped at both ends.
  return (
    <div
      className={`fixed inset-0 z-50 overflow-y-auto overscroll-contain transition-all duration-200 ${
        visible ? 'bg-black/30 backdrop-blur-[6px]' : 'bg-black/0 backdrop-blur-none'
      }`}
      onClick={onClose}
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <div onClick={(e) => e.stopPropagation()} className={`w-full ${maxWidthClassName}`}>
          {children}
        </div>
      </div>
    </div>
  );
}

import * as React from "react";
import { Zap } from "lucide-react";
import { useChat } from "./chat-provider";
import { PresenceAvatar } from "./presence-avatar";
import { playBuzz } from "./sounds";

/**
 * Zumbido recibido: ocupa toda la pantalla. El portal entero se sacude, la pantalla destella en rojo,
 * suena fuerte y el celular vibra. Si la pestaña estaba en segundo plano, el efecto se muestra al volver.
 * No se cierra solo: queda en pantalla hasta que la persona toque Responder o Cerrar (o pulse Esc).
 */
export function BuzzOverlay() {
  const { buzzAlert, clearBuzzAlert, openConversation, contactsById, me } = useChat();
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    if (!buzzAlert) return;
    const soundsOn = me?.profile.sounds !== false;
    // Suena aunque la pestaña no esté a la vista: es lo que avisa
    if (soundsOn) playBuzz(true);

    const show = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", show);
      setVisible(true);
      navigator.vibrate?.([300, 100, 300, 100, 500]);
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const root = document.getElementById("root");
      if (root && !reduced) {
        root.classList.remove("animate-chat-quake");
        void root.offsetWidth; // reinicia la animación si llegan dos zumbidos seguidos
        root.classList.add("animate-chat-quake");
        window.setTimeout(() => root.classList.remove("animate-chat-quake"), 1200);
      }
    };
    show();
    document.addEventListener("visibilitychange", show);
    return () => {
      document.removeEventListener("visibilitychange", show);
    };
  }, [buzzAlert, me?.profile.sounds]);

  // Esc también lo cierra (es una acción de la persona, no un cierre automático)
  React.useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setVisible(false);
        clearBuzzAlert();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, clearBuzzAlert]);

  if (!buzzAlert || !visible) return null;
  const sender = contactsById.get(buzzAlert.senderId);
  const close = () => {
    setVisible(false);
    clearBuzzAlert();
  };

  return (
    <div role="alertdialog" aria-label={`${buzzAlert.senderName} te envió un zumbido`} className="fixed inset-0 z-[90] grid place-items-center">
      <div className="absolute inset-0 animate-chat-flash bg-brand opacity-90" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_30%,rgba(0,0,0,0.55)_100%)]" />
      <div className="relative grid animate-chat-zap justify-items-center gap-5 px-6 text-center text-white">
        <div className="relative">
          <span className="absolute -inset-6 animate-ping rounded-full bg-white/30" />
          <span className="relative grid size-36 place-items-center rounded-full bg-white text-brand shadow-2xl sm:size-44">
            <Zap className="size-20 fill-current sm:size-24" strokeWidth={1.5} />
          </span>
          <PresenceAvatar name={buzzAlert.senderName} avatarUrl={sender?.presence.avatarUrl} size="lg" className="absolute -right-2 -bottom-2 rounded-full ring-4 ring-white" />
        </div>
        <div className="grid gap-1">
          <p className="text-4xl font-black tracking-tight uppercase drop-shadow-lg sm:text-6xl">¡Zumbido!</p>
          <p className="text-lg font-medium drop-shadow sm:text-2xl">{buzzAlert.senderName} te está llamando la atención</p>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            autoFocus
            onClick={() => {
              openConversation(buzzAlert.conversationId);
              close();
            }}
            className="h-11 rounded-full bg-white px-6 text-sm font-semibold text-neutral-950 shadow-lg transition-transform hover:scale-105"
          >
            Responder
          </button>
          <button type="button" onClick={close} className="h-11 rounded-full px-6 text-sm font-semibold text-white ring-2 ring-white/70 transition-colors hover:bg-white/15">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

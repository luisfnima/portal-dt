import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { CalendarClock, Check, Globe2, HelpCircle, Lock, MapPin, Pencil, Trash2, Users, Video, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, SwitchRow, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent, DialogHeader, Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, useConfirm } from "@/components/ui/overlay";
import { Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { conversationName, useConversations } from "@/components/chat/chat-provider";
import { EVENT_KIND_META, eventDay, eventTime, isLive, type CalendarEvent, type EventKind, type RsvpResponse } from "../workspace/data";
import { PeoplePicker } from "../workspace/people-picker";
import { PersonAvatar } from "../workspace/ui";

const limaParts = (iso: string) => {
  const d = new Date(Date.parse(iso) - 5 * 3_600_000).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
};
/** Fecha y hora escritas en hora de Lima (Perú no cambia de hora) */
const fromLima = (date: string, time: string) => `${date}T${time}:00-05:00`;

const nextHalfHour = () => {
  const now = new Date(Date.now() - 5 * 3_600_000);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const start = Math.min(23 * 60, Math.ceil((mins + 15) / 30) * 30);
  return `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
};
const plusMinutes = (time: string, n: number) => {
  const [h, m] = time.split(":").map(Number);
  const t = Math.min(23 * 60 + 59, h! * 60 + m! + n);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

export function EventDialog({
  open,
  date,
  event,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  date?: string;
  event?: CalendarEvent;
  onOpenChange: (o: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { data: conversations } = useConversations();
  const groups = (conversations ?? []).filter((c) => c.kind === "GROUP");
  const [title, setTitle] = React.useState("");
  const [kind, setKind] = React.useState<EventKind>("MEETING");
  const [day, setDay] = React.useState("");
  const [start, setStart] = React.useState("09:00");
  const [end, setEnd] = React.useState("10:00");
  const [allDay, setAllDay] = React.useState(false);
  const [location, setLocation] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isPublic, setIsPublic] = React.useState(false);
  const [conversationId, setConversationId] = React.useState("");
  const [attendees, setAttendees] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (event) {
      const s = limaParts(event.startsAt);
      const e = limaParts(event.endsAt);
      setTitle(event.title);
      setKind(event.kind);
      setDay(s.date);
      setStart(s.time);
      setEnd(e.time);
      setAllDay(event.allDay);
      setLocation(event.location);
      setDescription(event.description);
      setIsPublic(event.isPublic);
      setConversationId(event.conversation?.id ?? "");
      setAttendees(event.attendees.map((a) => a.id).filter((id) => id !== user?.id));
    } else {
      const s = nextHalfHour();
      setTitle("");
      setKind("MEETING");
      setDay(date ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date()));
      setStart(s);
      setEnd(plusMinutes(s, 60));
      setAllDay(false);
      setLocation("");
      setDescription("");
      setIsPublic(false);
      setConversationId("");
      setAttendees([]);
    }
  }, [open, event, date, user?.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allDay && end <= start) return toast.error("La hora de fin debe ser posterior al inicio");
    setSaving(true);
    try {
      const body = {
        title,
        kind,
        description,
        location,
        allDay,
        isPublic,
        conversationId: conversationId || null,
        attendeeIds: attendees,
        startsAt: fromLima(day, allDay ? "00:00" : start),
        endsAt: fromLima(day, allDay ? "23:59" : end),
      };
      const saved = event ? await api.patch<CalendarEvent>(`/calendar/${event.id}`, body) : await api.post<CalendarEvent>("/calendar", body);
      await qc.invalidateQueries({ queryKey: ["calendar"] });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      toast.success(event ? "Evento actualizado" : attendees.length ? `Evento creado · ${attendees.length} invitados avisados` : "Evento creado");
      onOpenChange(false);
      onSaved?.(saved.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader title={event ? "Editar evento" : "Nuevo evento"} description="Los invitados reciben un aviso y lo ven en su calendario." />
        <form onSubmit={submit} className="grid max-h-[70vh] gap-4 overflow-y-auto pr-1">
          <Field label="Título">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej.: Reunión de cierre de mes" required minLength={2} maxLength={120} autoFocus />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(EVENT_KIND_META) as EventKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                aria-pressed={kind === k}
                className={cn("flex h-8 items-center gap-2 rounded-full border px-3 text-13 font-medium transition-colors", kind === k ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
              >
                <span className={cn("size-2 rounded-full", EVENT_KIND_META[k].dot)} />
                {EVENT_KIND_META[k].label}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Field label="Día">
              <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
            </Field>
            {!allDay && (
              <>
                <Field label="Inicio">
                  <Input
                    type="time"
                    value={start}
                    onChange={(e) => {
                      const dur = Math.max(15, toMin(end) - toMin(start));
                      setStart(e.target.value);
                      setEnd(plusMinutes(e.target.value, dur));
                    }}
                    required
                  />
                </Field>
                <Field label="Fin">
                  <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
                </Field>
              </>
            )}
          </div>
          <div className="rounded-lg border px-4">
            <SwitchRow title="Todo el día" checked={allDay} onCheckedChange={setAllDay} />
          </div>
          <Field label="Invitados">
            <PeoplePicker value={attendees} onChange={setAttendees} placeholder="Invitar" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Lugar o enlace">
              <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Sala de capacitación · Sede 1" maxLength={200} />
            </Field>
            <Field label="Llamada en el chat" hint="Grupo o canal donde se hace la reunión.">
              <NativeSelect value={conversationId} onChange={(e) => setConversationId(e.target.value)}>
                <option value="">Sin llamada</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {conversationName(g, user?.id ?? "")}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Descripción">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Agenda, materiales, qué preparar…" maxLength={2000} className="min-h-20" />
          </Field>
          <div className="rounded-lg border px-4">
            <SwitchRow title="Visible para toda la empresa" description="Si lo apagas, solo lo ven tú y tus invitados." checked={isPublic} onCheckedChange={setIsPublic} />
          </div>
          <div className="sticky bottom-0 flex justify-end gap-2 bg-background pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={saving}>
              {event ? "Guardar" : "Crear evento"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h! * 60 + m!;
};

const RSVP: { value: Exclude<RsvpResponse, "PENDING">; label: string; icon: React.ElementType }[] = [
  { value: "YES", label: "Asistiré", icon: Check },
  { value: "MAYBE", label: "Tal vez", icon: HelpCircle },
  { value: "NO", label: "No podré", icon: X },
];
const RSVP_LABEL: Record<RsvpResponse, string> = { YES: "Asistirá", MAYBE: "Tal vez", NO: "No asistirá", PENDING: "Sin responder" };

/** Detalle de un evento: cuándo, dónde, invitados y confirmación de asistencia */
export function EventSheet({ eventId, event, onClose, onEdit }: { eventId: string | null; event?: CalendarEvent; onClose: () => void; onEdit: (e: CalendarEvent) => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: fetched, isError } = useQuery({
    queryKey: ["calendar", "event", eventId],
    queryFn: () => api.get<CalendarEvent>(`/calendar/${eventId}`),
    enabled: !!eventId,
    initialData: event,
  });
  const e = fetched;

  const respond = async (response: RsvpResponse) => {
    if (!e) return;
    try {
      const saved = await api.post<CalendarEvent>(`/calendar/${e.id}/respond`, { response });
      qc.setQueryData(["calendar", "event", e.id], saved);
      void qc.invalidateQueries({ queryKey: ["calendar"] });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const remove = async () => {
    if (!e || !(await confirm({ title: "¿Cancelar el evento?", description: "Se borra del calendario y los invitados reciben un aviso.", confirmText: "Cancelar evento", destructive: true }))) return;
    try {
      await api.del(`/calendar/${e.id}`);
      toast.success("Evento cancelado");
      void qc.invalidateQueries({ queryKey: ["calendar"] });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const meta = e ? EVENT_KIND_META[e.kind] : undefined;
  const canEdit = e && (e.mine || user?.role.key === "admin");
  const counts = e ? { YES: 0, MAYBE: 0, NO: 0, PENDING: 0, ...Object.fromEntries(["YES", "MAYBE", "NO", "PENDING"].map((r) => [r, e.attendees.filter((a) => a.response === r).length])) } : null;

  return (
    <Sheet open={!!eventId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        {isError ? (
          <>
            <SheetHeader title="Evento no disponible" description="Puede que lo hayan cancelado o que no estés invitado." />
            <SheetBody />
          </>
        ) : !e || !meta ? (
          <>
            <SheetHeader title="Cargando…" />
            <SheetBody>
              <Skeleton className="h-40" />
            </SheetBody>
          </>
        ) : (
          <>
            <SheetHeader title={e.title} description={`${meta.label} · organiza ${e.createdBy?.name ?? "—"}`} />
            <SheetBody className="grid content-start gap-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", meta.chip)}>{meta.label}</span>
                <span className="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  {e.isPublic ? <Globe2 className="size-3" /> : <Lock className="size-3" />}
                  {e.isPublic ? "Toda la empresa" : "Solo invitados"}
                </span>
                {isLive(e) && <span className="rounded-md bg-brand px-2 py-0.5 text-xs font-semibold text-white">En curso</span>}
              </div>
              <dl className="grid gap-3 text-13">
                <div className="flex items-start gap-3">
                  <CalendarClock className="mt-0.5 size-4 text-muted-foreground" />
                  <div>
                    <dd className="font-medium">{eventDay(e.startsAt)}</dd>
                    <dd className="text-muted-foreground tabular-nums">{eventTime(e)} (hora de Lima)</dd>
                  </div>
                </div>
                {e.location && (
                  <div className="flex items-start gap-3">
                    <MapPin className="mt-0.5 size-4 text-muted-foreground" />
                    <dd className="break-words">{/^https?:\/\//.test(e.location) ? <a href={e.location} target="_blank" rel="noreferrer" className="text-brand hover:underline">{e.location}</a> : e.location}</dd>
                  </div>
                )}
                {e.conversation && (
                  <div className="flex items-center gap-3">
                    <Video className="size-4 text-muted-foreground" />
                    <dd className="flex-1">Llamada en «{e.conversation.title ?? "grupo"}»</dd>
                    <Button size="sm" onClick={() => navigate(`/app/chat?c=${e.conversation!.id}`)}>
                      <Video /> Ir a la sala
                    </Button>
                  </div>
                )}
              </dl>
              {e.description && <p className="rounded-xl bg-muted/50 px-4 py-3 text-13 whitespace-pre-wrap">{e.description}</p>}

              <div className="grid gap-2">
                <p className="text-13 font-medium">¿Asistirás?</p>
                <div className="flex flex-wrap gap-2">
                  {RSVP.map((r) => (
                    <Button key={r.value} type="button" size="sm" variant={e.myResponse === r.value ? "default" : "outline"} onClick={() => void respond(r.value)}>
                      <r.icon /> {r.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid gap-2">
                <div className="flex items-center gap-2 text-13">
                  <Users className="size-4 text-muted-foreground" />
                  <span className="font-medium">{e.attendees.length} invitados</span>
                  {counts && (
                    <span className="text-xs text-muted-foreground">
                      · {counts.YES} sí · {counts.MAYBE} tal vez · {counts.NO} no
                    </span>
                  )}
                </div>
                <ul className="grid gap-1">
                  {e.attendees.map((a) => (
                    <li key={a.id} className="flex items-center gap-2.5 rounded-lg px-1 py-1">
                      <PersonAvatar person={a} showStatus />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate text-13 font-medium">{a.name}</span>
                        {a.position && <span className="truncate text-[11px] text-muted-foreground">{a.position}</span>}
                      </span>
                      <span className={cn("text-xs", a.response === "YES" ? "text-success" : a.response === "NO" ? "text-brand" : "text-muted-foreground")}>{RSVP_LABEL[a.response]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </SheetBody>
            {canEdit && (
              <SheetFooter className="justify-between">
                <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void remove()}>
                  <Trash2 /> Cancelar evento
                </Button>
                <Button variant="outline" onClick={() => onEdit(e)}>
                  <Pencil /> Editar
                </Button>
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

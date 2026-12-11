import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  Award,
  Cake,
  Camera,
  Clock3,
  FileText,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Sparkles,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/auth";
import { useDocumentTitle } from "@/providers/branding";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Card, Skeleton } from "@/components/ui/misc";
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { PresenceAvatar } from "@/components/chat/presence-avatar";
import { CHAT_KEYS } from "@/components/chat/chat-provider";
import { PEOPLE_KEY, PersonActions, RoleBadge, StatusLine, birthdayLabel, tenure, useLivePresence, type Person, type PersonProfile } from "./shared";

const dateFmt = new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "long", year: "numeric" });
const relFmt = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
function ago(iso: string) {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [30, "day"],
    [12, "month"],
  ];
  let v = diff;
  for (const [n, unit] of steps) {
    if (Math.abs(v) < n) return relFmt.format(Math.round(v), unit);
    v /= n;
  }
  return relFmt.format(Math.round(v), "year");
}

/** Perfil de una persona: cargo, línea de reporte, equipo, reconocimientos y actividad */
export function ProfilePage() {
  const { id = "" } = useParams();
  const { user, can } = useAuth();
  const { data: p, isLoading, isError } = useQuery({ queryKey: [...PEOPLE_KEY, id], queryFn: () => api.get<PersonProfile>(`/people/${id}`), enabled: !!id });
  const presence = useLivePresence(id, p?.presence);
  const [editing, setEditing] = React.useState(false);
  useDocumentTitle(p?.name ?? "Perfil");
  const isMe = user?.id === id;

  if (isLoading) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-52 rounded-xl" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-64 rounded-xl lg:col-span-2" />
        </div>
      </div>
    );
  }
  if (isError || !p || !presence) {
    return <EmptyState icon={Users} title="No encontramos a esta persona" description="Puede que su usuario esté desactivado." action={<Button asChild variant="outline"><Link to="/app/personas">Volver a Personas</Link></Button>} />;
  }

  const time = tenure(p.hireDate);
  return (
    <div className="grid gap-5">
      <Link to="/app/personas" className="inline-flex w-fit items-center gap-1.5 text-13 text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Personas
      </Link>

      {/* Portada */}
      <Card className="overflow-hidden">
        <div className="relative h-28 overflow-hidden bg-[#0A0A0A] sm:h-32">
          <img src="/isotipo-dark.png" alt="" aria-hidden className="absolute -top-10 right-6 size-52 opacity-[0.07]" />
          <img src="/logo-dark.png" alt="" aria-hidden className="absolute bottom-4 left-6 h-5 opacity-40 sm:left-auto sm:right-8" />
        </div>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4 px-5 pb-5 sm:px-7">
          <PresenceAvatar
            name={p.name}
            avatarUrl={presence.avatarUrl}
            status={presence.status}
            size="xl"
            className="-mt-10 sm:-mt-12 [&>img]:size-24 [&>img]:ring-4 [&>img]:ring-card [&>span:first-child]:size-24 [&>span:first-child]:ring-4 [&>span:first-child]:ring-card [&>span:first-child]:text-2xl"
          />
          <div className="grid min-w-0 flex-1 gap-1 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{p.name}</h1>
              <RoleBadge role={p.role} />
              {isMe && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">Tú</span>}
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{p.position || p.role.name}</span>
              {p.area && <> · {p.area}</>}
              {p.site && <> · {p.site.name}</>}
            </p>
            <StatusLine presence={presence} className="mt-0.5" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isMe ? (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil /> Editar mi perfil
              </Button>
            ) : (
              <PersonActions person={p} />
            )}
            {can("users.manage") && (
              <Button asChild variant="ghost" title="Cargo, área, sede y supervisor se editan en Administración">
                <Link to="/admin/usuarios">
                  <UserCog /> Administrar
                </Link>
              </Button>
            )}
          </div>
        </div>
        {/* Cifras rápidas */}
        <div className="grid grid-cols-2 border-t sm:grid-cols-4">
          <Stat label="Reconocimientos" value={p.stats.kudos} />
          <Stat label="Publicaciones" value={p.stats.posts} />
          <Stat label="Comentarios" value={p.stats.comments} />
          <Stat label="Personas a cargo" value={p.stats.reports} />
        </div>
      </Card>

      <div className="grid items-start gap-5 lg:grid-cols-3">
        {/* Columna izquierda */}
        <div className="grid gap-5">
          <Block title="Acerca de" icon={FileText}>
            {p.bio ? <p className="text-13 leading-relaxed whitespace-pre-line">{p.bio}</p> : <Muted>{isMe ? "Cuéntale al equipo quién eres y en qué te pueden buscar." : "Aún no escribió una descripción."}</Muted>}
            <dl className="mt-4 grid gap-2.5 border-t pt-4 text-13">
              <Info icon={Mail} label="Correo">
                <a href={`mailto:${p.email}`} className="truncate hover:text-brand">{p.email}</a>
              </Info>
              {p.phone && (
                <Info icon={Phone} label="Teléfono">
                  <a href={`tel:${p.phone}`} className="hover:text-brand">{p.phone}</a>
                </Info>
              )}
              {p.site && <Info icon={MapPin} label="Sede">{p.site.name}</Info>}
              {time && (
                <Info icon={Clock3} label="En DreamTeam">
                  {time}
                  {p.hireDate && <span className="text-muted-foreground"> · desde {dateFmt.format(new Date(`${p.hireDate}T12:00:00`))}</span>}
                </Info>
              )}
              {p.birthday && <Info icon={Cake} label="Cumpleaños">{birthdayLabel(p.birthday)}</Info>}
            </dl>
          </Block>

          <Block title="Habilidades" icon={Sparkles}>
            {p.skills.length ? (
              <div className="flex flex-wrap gap-1.5">
                {p.skills.map((s) => (
                  <span key={s} className="rounded-md border bg-surface px-2 py-1 text-xs font-medium">{s}</span>
                ))}
              </div>
            ) : (
              <Muted>{isMe ? "Agrega lo que mejor sabes hacer: idiomas, productos, herramientas." : "Sin habilidades registradas."}</Muted>
            )}
          </Block>
        </div>

        {/* Columna central y derecha */}
        <div className="grid gap-5 lg:col-span-2">
          <Block title="Línea de reporte" icon={Users} description="Jerarquía de quién reporta a quién">
            <ReportingLine person={p} presence={presence} />
          </Block>

          {p.team.length > 0 && (
            <Block title={`Equipo a cargo · ${p.team.length}`} icon={Users}>
              <div className="grid gap-2 sm:grid-cols-2">
                {p.team.map((t) => (
                  <MiniPerson key={t.id} person={t} />
                ))}
              </div>
            </Block>
          )}

          <div className="grid items-start gap-5 xl:grid-cols-2">
            <Block title="Reconocimientos" icon={Award}>
              {p.kudos.length ? (
                <ul className="grid gap-3">
                  {p.kudos.map((k) => (
                    <li key={k.id} className="rounded-lg bg-surface p-3">
                      <p className="text-13 font-medium">🏆 {k.title}</p>
                      {k.body && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{k.body}</p>}
                      <p className="mt-1.5 text-[11px] text-muted-foreground">
                        {k.from ? <>De {k.from.name}</> : "Del equipo"} · {ago(k.at)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <Muted>Todavía no tiene reconocimientos en DreamZone.</Muted>
              )}
            </Block>

            <Block title="Actividad reciente" icon={MessageSquare}>
              {p.activity.length ? (
                <ol className="relative grid gap-4 before:absolute before:top-1.5 before:bottom-1.5 before:left-[5px] before:w-px before:bg-border">
                  {p.activity.slice(0, 8).map((a, i) => (
                    <li key={i} className="relative pl-6">
                      <span className={cn("absolute top-1.5 left-0 size-[11px] rounded-full ring-2 ring-card", a.kind === "post" ? "bg-foreground/70" : "bg-brand")} />
                      <p className="text-13">{a.text}</p>
                      <p className="text-[11px] text-muted-foreground">{ago(a.at)}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                <Muted>Sin actividad reciente.</Muted>
              )}
            </Block>
          </div>
        </div>
      </div>

      {isMe && <EditProfileSheet open={editing} onOpenChange={setEditing} profile={p} avatarUrl={presence.avatarUrl} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="grid gap-0.5 border-r px-5 py-3.5 last:border-r-0 max-sm:[&:nth-child(2)]:border-r-0 max-sm:[&:nth-child(-n+2)]:border-b sm:px-7">
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function Block({ title, icon: Icon, description, children }: { title: string; icon: React.ElementType; description?: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center gap-2">
        <Icon className="size-4 text-brand" />
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <span className="hidden text-xs text-muted-foreground sm:inline">· {description}</span>}
      </div>
      {children}
    </Card>
  );
}

const Muted = ({ children }: { children: React.ReactNode }) => <p className="text-13 text-muted-foreground">{children}</p>;

function Info({ icon: Icon, label, children }: { icon: React.ElementType; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <dt className="sr-only">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function MiniPerson({ person, highlight }: { person: Person; highlight?: boolean }) {
  const presence = useLivePresence(person.id, person.presence)!;
  return (
    <Link
      to={`/app/personas/${person.id}`}
      className={cn("flex items-center gap-3 rounded-lg border p-2.5 transition-colors hover:bg-accent/60", highlight && "border-foreground/20 bg-surface")}
    >
      <PresenceAvatar name={person.name} avatarUrl={presence.avatarUrl} status={presence.status} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-13 font-medium">{person.name}</p>
        <p className="truncate text-xs text-muted-foreground">{person.position || person.role.name}</p>
      </div>
      <RoleBadge role={person.role} className="hidden sm:inline-flex" />
    </Link>
  );
}

/** Jefes (de arriba hacia abajo) → la persona → resumen de su equipo */
function ReportingLine({ person, presence }: { person: PersonProfile; presence: Person["presence"] }) {
  const bosses = [...person.chain].reverse();
  return (
    <div className="grid gap-0">
      {!bosses.length && <p className="mb-3 text-13 text-muted-foreground">{person.level === 0 ? "Está en lo más alto de la estructura." : "Aún no tiene supervisor asignado."}</p>}
      {bosses.map((b) => (
        <React.Fragment key={b.id}>
          <MiniPerson person={b} />
          <Connector />
        </React.Fragment>
      ))}
      <MiniPerson person={{ ...person, presence }} highlight />
      {person.team.length > 0 && (
        <>
          <Connector />
          <div className="flex items-center gap-3 rounded-lg border border-dashed p-2.5">
            <div className="flex -space-x-2">
              {person.team.slice(0, 5).map((t) => (
                <PresenceAvatar key={t.id} name={t.name} avatarUrl={t.presence.avatarUrl} size="sm" className="[&>*:first-child]:ring-2 [&>*:first-child]:ring-card" />
              ))}
            </div>
            <span className="text-13 text-muted-foreground">
              {person.team.length} {person.team.length === 1 ? "persona reporta" : "personas reportan"} a {person.name.split(" ")[0]}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

const Connector = () => <span aria-hidden className="ml-[30px] block h-3 w-px bg-border" />;

/** Cada persona edita su foto, su descripción y sus habilidades. Cargo, área y sede los define Administración. */
function EditProfileSheet({ open, onOpenChange, profile, avatarUrl }: { open: boolean; onOpenChange: (v: boolean) => void; profile: PersonProfile; avatarUrl: string | null }) {
  const qc = useQueryClient();
  const [bio, setBio] = React.useState(profile.bio);
  const [skills, setSkills] = React.useState<string[]>(profile.skills);
  const [skill, setSkill] = React.useState("");
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setBio(profile.bio);
      setSkills(profile.skills);
      setSkill("");
    }
  }, [open, profile]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: PEOPLE_KEY });
    qc.invalidateQueries({ queryKey: CHAT_KEYS.me });
  };

  const save = useMutation({
    mutationFn: () => api.patch("/people/me", { bio: bio.trim(), skills }),
    onSuccess: () => {
      toast.success("Perfil actualizado");
      refresh();
      onOpenChange(false);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const photo = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return api.post("/chat/me/avatar", fd);
    },
    onSuccess: () => {
      toast.success("Foto actualizada");
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const addSkill = () => {
    const s = skill.trim().slice(0, 40);
    if (s && !skills.some((x) => x.toLowerCase() === s.toLowerCase()) && skills.length < 15) setSkills([...skills, s]);
    setSkill("");
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader title="Editar mi perfil" description="Tu cargo, área, sede y supervisor los mantiene Administración." />
        <SheetBody className="grid gap-5">
          <div className="flex items-center gap-4">
            <PresenceAvatar name={profile.name} avatarUrl={avatarUrl} size="xl" />
            <div className="grid gap-1.5">
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={photo.isPending}>
                <Camera /> {photo.isPending ? "Subiendo…" : "Cambiar foto"}
              </Button>
              <p className="text-xs text-muted-foreground">JPG, PNG o WebP. Se usa en todo el portal y en el chat.</p>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) photo.mutate(f);
                e.target.value = "";
              }}
            />
          </div>

          <Field label="Acerca de mí" hint={`${bio.length}/600`}>
            <Textarea value={bio} onChange={(e) => setBio(e.target.value.slice(0, 600))} rows={5} placeholder="Ej.: Asesora de portabilidad con 3 años en la campaña. Pregúntame por ofertas convergentes." />
          </Field>

          <Field label="Habilidades" hint="Presiona Enter para agregar. Máximo 15.">
            <Input
              value={skill}
              onChange={(e) => setSkill(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addSkill();
                }
              }}
              onBlur={addSkill}
              placeholder="Ej.: Atención al cliente, Excel, Inglés"
              disabled={skills.length >= 15}
            />
          </Field>
          {skills.length > 0 && (
            <div className="-mt-2 flex flex-wrap gap-1.5">
              {skills.map((s) => (
                <span key={s} className="inline-flex items-center gap-1 rounded-md border bg-surface py-1 pr-1 pl-2 text-xs font-medium">
                  {s}
                  <button type="button" onClick={() => setSkills(skills.filter((x) => x !== s))} className="rounded p-0.5 hover:bg-accent" aria-label={`Quitar ${s}`}>
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </SheetBody>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "Guardando…" : "Guardar cambios"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

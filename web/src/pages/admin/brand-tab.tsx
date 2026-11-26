import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImageUp, RefreshCw, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from "@/components/ui/misc";
import { useConfirm } from "@/components/ui/overlay";

type Chart = { predictive: string; manual: string; short: string; long: string };
type Brand = {
  companyName: string;
  footerText: string;
  primary: string;
  secondary: string;
  font: string;
  chart: Chart;
  logo: { type: string; version: number } | null;
  fonts: string[];
};
type Form = Omit<Brand, "logo" | "fonts">;

const KEY = ["admin", "brand"];
/** Ancho máximo del logo que se guarda: se ve nítido en el correo (200 px en pantalla, x2 en retina) y pesa poco */
const LOGO_MAX_WIDTH = 1200;

/** Reduce el logo en el navegador antes de subirlo (un PNG de 9000 px pesa de más en cada correo) */
async function shrinkLogo(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("No se pudo leer la imagen"));
      i.src = url;
    });
    if (img.naturalWidth <= LOGO_MAX_WIDTH) return file;
    const scale = LOGO_MAX_WIDTH / img.naturalWidth;
    const canvas = document.createElement("canvas");
    canvas.width = LOGO_MAX_WIDTH;
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo procesar la imagen"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ColorField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex gap-2">
        <Input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="w-12 shrink-0 cursor-pointer p-1" aria-label={`${label} (selector)`} />
        <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono" aria-label={label} />
      </div>
    </Field>
  );
}

/** Administración → Configuración → Marca empresa: lo que usan todos los correos del Centro de Reportes */
export function BrandTab() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<Brand>("/settings/brand") });
  const { run, pending } = useAction();
  const [form, setForm] = React.useState<Form | null>(null);
  const [logoUrl, setLogoUrl] = React.useState<string | null>(null);
  const [previewKey, setPreviewKey] = React.useState(0);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (data && !form) {
      const { logo: _l, fonts: _f, ...rest } = data;
      setForm(rest);
    }
  }, [data, form]);

  // Logo guardado (la ruta exige sesión de administrador: se pide como blob)
  const version = data?.logo?.version;
  React.useEffect(() => {
    if (!version) return setLogoUrl(null);
    let url: string | null = null;
    api
      .blobUrl("/settings/brand/logo")
      .then((u) => {
        url = u;
        setLogoUrl(u);
      })
      .catch(() => setLogoUrl(null));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [version]);

  // Vista previa del correo (HTML que arma el servidor con la marca guardada)
  const { data: previewHtml } = useQuery({
    queryKey: [...KEY, "preview", previewKey, version],
    queryFn: async () => {
      const u = await api.blobUrl("/settings/brand/preview");
      const html = await (await fetch(u)).text();
      URL.revokeObjectURL(u);
      return html;
    },
  });

  if (!data || !form) return <Skeleton className="h-96" />;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const setChart = (k: keyof Chart, v: string) => setForm((f) => (f ? { ...f, chart: { ...f.chart, [k]: v } } : f));
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: KEY });
    setPreviewKey((k) => k + 1);
  };

  const upload = async (file: File) => {
    const blob = await shrinkLogo(file);
    const fd = new FormData();
    fd.append("logo", blob, blob === file ? file.name : "logo.png");
    await run(() => api.post("/settings/brand/logo", fd), { success: "Logo actualizado" });
    await refresh();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid content-start gap-6">
        <Card>
          <CardHeader>
            <div className="grid gap-1">
              <CardTitle>Logo de la empresa</CardTitle>
              <CardDescription>Va en la cabecera de todos los correos. PNG con fondo transparente o blanco; se reduce solo a 1200 px de ancho.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="flex min-h-28 items-center justify-center rounded-lg border border-dashed bg-white p-6">
              {logoUrl ? <img src={logoUrl} alt="Logo de la empresa" className="max-h-24 max-w-full object-contain" /> : <span className="text-13 text-neutral-500">Sin logo: los correos muestran el nombre de la empresa.</span>}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void upload(f);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" loading={pending} onClick={() => fileRef.current?.click()}>
                <ImageUp /> {data.logo ? "Cambiar logo" : "Subir logo"}
              </Button>
              {data.logo && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onClick={async () => {
                    if (await confirm({ title: "¿Quitar el logo?", description: "Los correos mostrarán el nombre de la empresa en su lugar.", confirmText: "Quitar", destructive: true })) {
                      await run(() => api.del("/settings/brand/logo"), { success: "Logo quitado" });
                      await refresh();
                    }
                  }}
                >
                  <Trash2 /> Quitar
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="grid gap-1">
              <CardTitle>Empresa y tipografía</CardTitle>
              <CardDescription>Lato y las demás fuentes se ven en Apple Mail, iPhone y Outlook para Mac; Gmail y Outlook de Windows usan Arial en su lugar.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Razón social">
              <Input value={form.companyName} onChange={(e) => set("companyName", e.target.value)} />
            </Field>
            <Field label="Fuente de los correos">
              <NativeSelect value={form.font} onChange={(e) => set("font", e.target.value)}>
                {data.fonts.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Pie del correo" hint="Por ejemplo: razón social, RUC, dirección o web." className="sm:col-span-2">
              <Input value={form.footerText} onChange={(e) => set("footerText", e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="grid gap-1">
              <CardTitle>Paleta</CardTitle>
              <CardDescription>Colores del logo para títulos y destacados, y los colores de los cortes del reporte de consumo.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <ColorField label="Color principal" value={form.primary} onChange={(v) => set("primary", v)} hint="Franja de la cabecera, etiquetas y destacados." />
            <ColorField label="Color secundario" value={form.secondary} onChange={(v) => set("secondary", v)} hint="Títulos y encabezados de tabla." />
            <ColorField label="Predictivo" value={form.chart.predictive} onChange={(v) => setChart("predictive", v)} />
            <ColorField label="Manual" value={form.chart.manual} onChange={(v) => setChart("manual", v)} />
            <ColorField label="Menos de 1 min" value={form.chart.short} onChange={(v) => setChart("short", v)} />
            <ColorField label="1 min o más" value={form.chart.long} onChange={(v) => setChart("long", v)} />
          </CardContent>
        </Card>

        <div>
          <Button
            loading={pending}
            onClick={async () => {
              const ok = await run(() => api.put("/settings/brand", form), { success: "Marca guardada: los próximos correos ya salen así" });
              if (ok) await refresh();
            }}
          >
            <Save /> Guardar marca
          </Button>
        </div>
      </div>

      <Card className="h-fit lg:sticky lg:top-20">
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="grid gap-1">
              <CardTitle>Vista previa del correo</CardTitle>
              <CardDescription>Con la marca guardada. Guarda para ver los cambios.</CardDescription>
            </div>
            <Button variant="ghost" size="icon-sm" onClick={() => setPreviewKey((k) => k + 1)} aria-label="Actualizar vista previa">
              <RefreshCw />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {previewHtml ? (
            <iframe title="Vista previa del correo" srcDoc={previewHtml} sandbox="" className="h-[460px] w-full rounded-lg border bg-white" />
          ) : (
            <Skeleton className="h-[460px]" />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

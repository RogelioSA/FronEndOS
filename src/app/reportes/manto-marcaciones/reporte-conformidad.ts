import { jsPDF } from 'jspdf';
import { firstValueFrom } from 'rxjs';
import type { ApiService } from '../../services/api.service';
import { emparejarMarcaciones } from '../../utils/tramos-asistencia';

export interface ImagenConformidad {
  base64: string;
  ancho: number;
  alto: number;
}

export async function leerImagenConformidad(origen: string | Blob): Promise<ImagenConformidad> {
  const archivo = typeof origen === 'string' ? await descargarImagen(origen) : origen;
  let imagen: ImageBitmap;
  try {
    imagen = await createImageBitmap(archivo);
  } catch (error) {
    if (typeof origen === 'string' || archivo.type.startsWith('image/')) throw error;
    const texto = (await archivo.text()).trim();
    const enlace = /^[{"]/.test(texto) ? JSON.parse(texto) : texto;
    return leerImagenConformidad(typeof enlace === 'string' ? enlace : enlace?.url ?? enlace?.adjuntoUrl ?? '');
  }

  try {
    const escala = Math.min(1, 550 / imagen.width, 350 / imagen.height);
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, Math.round(imagen.width * escala));
    lienzo.height = Math.max(1, Math.round(imagen.height * escala));
    const contexto = lienzo.getContext('2d');
    if (!contexto) throw new Error('No se pudo preparar la imagen');
    contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    return { base64: lienzo.toDataURL('image/png'), ancho: lienzo.width, alto: lienzo.height };
  } finally {
    imagen.close();
  }
}

async function descargarImagen(ruta: string): Promise<Blob> {
  if (!ruta) throw new Error('El adjunto no tiene una imagen');
  const enlace = new URL(ruta, document.baseURI);
  if (!/^https?:$/.test(enlace.protocol) && !/^data:image\//i.test(ruta)) {
    throw new Error('La URL del adjunto no es válida');
  }
  // La vista previa puede haber guardado una respuesta sin CORS para el mismo enlace.
  const respuesta = await fetch(enlace.href, { cache: 'no-store' });
  if (!respuesta.ok) throw new Error('No se pudo descargar la imagen');
  return respuesta.blob();
}

interface MarcacionConformidad {
  id: number;
  fecha: string;
  fechaJornal: string;
  tipoEvento: number;
  ordenTrabajo?: { id?: number; nombre?: string; descripcion?: string } | null;
  observacion?: string | null;
  adjuntos?: { tipo: number; adjuntoId: number }[] | null;
  registroAsistenciaAdjuntos?: MarcacionConformidad['adjuntos'];
}

interface DatosConformidad {
  personal: string;
  dni: string;
  personalId: number;
  fechas: string[];
  marcaciones: MarcacionConformidad[];
  firmasPorJornal?: ReadonlyMap<string, number>;
}

const ANCHOS = [18, 19, 19, 16, 36, 27, 39, 26];
const ANCHO_TABLA = ANCHOS.reduce((total, ancho) => total + ancho, 0);
const TITULOS = ['FECHA', 'HORA DE INGRESO', 'HORA DE SALIDA', 'TOTAL DE HORAS', 'UBICACIÓN',
  'N° DE ORDEN DE SERVICIO', 'OBSERVACIONES', 'FIRMA'];
const MARGEN = 5;
const TITULO_PT = 10;
const CABECERA_PT = 7;
const ALTO_CABECERA_TABLA = 8;
const ALTO_LINEA = 2.5;
const ALTO_MINIMO_FIRMA = 12;

function formatearFecha(fecha: string): string {
  return fecha.split('-').reverse().join('/');
}

function horaMarcacion(marca: MarcacionConformidad | undefined, jornal: string, fechaEfectiva?: Date): string {
  if (!marca) return '';
  const fecha = fechaEfectiva ?? new Date(marca.fecha);
  if (!Number.isFinite(fecha.getTime())) return '';
  const dia = fecha.toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const hora = fecha.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  return dia === formatearFecha(jornal) ? hora : `${dia}\n${hora}`;
}

function formatearDuracion(segundos: number | null): string {
  if (segundos === null) return '';
  return [Math.floor(segundos / 3600), Math.floor(segundos / 60) % 60, segundos % 60]
    .map(valor => String(valor).padStart(2, '0')).join(':');
}

function prepararJornales(datos: DatosConformidad) {
  const porFecha = new Map(datos.fechas.map(fecha => [fecha, [] as MarcacionConformidad[]]));
  for (const registro of datos.marcaciones) {
    porFecha.get(registro.fechaJornal?.slice(0, 10))?.push(registro);
  }

  let diasTrabajados = 0;
  const jornales = [...porFecha].map(([fecha, registros]) => {
    const tramos = emparejarMarcaciones(registros, registro =>
      String(registro.ordenTrabajo?.id ?? registro.ordenTrabajo?.nombre ?? 'OFICINA'),
      true
    ).filter(tramo => tramo.segundos !== null);
    if (!tramos.length) {
      return { fecha, adjunto: undefined, filas: [['', '', '', '', '', '']] };
    }
    diasTrabajados++;

    const firmaLocal = datos.firmasPorJornal?.get(fecha);
    const adjunto = firmaLocal ? { adjuntoId: firmaLocal } : registros.flatMap(registro => [...(registro.adjuntos ?? []), ...(registro.registroAsistenciaAdjuntos ?? [])]).find(
      firma => firma?.tipo === 3 && Number.isSafeInteger(firma.adjuntoId) && firma.adjuntoId > 0
    );
    const filas = tramos.map(({ entrada, salida, segundos, fechaSalidaEfectiva }) => {
      const marcas = [entrada, salida].filter(marca => marca !== undefined);
      const unir = (valores: (string | null | undefined)[]) => [...new Set(valores.filter(Boolean))].join('\n');
      return [
        horaMarcacion(entrada, fecha), horaMarcacion(salida, fecha, fechaSalidaEfectiva), formatearDuracion(segundos),
        unir(marcas.map(marca => marca.ordenTrabajo?.descripcion)),
        unir(marcas.map(marca => marca.ordenTrabajo?.nombre)),
        unir(marcas.map(marca => marca.observacion))
      ];
    });
    return { fecha, adjunto, filas };
  });
  return { jornales, diasTrabajados };
}

export async function crearReporteConformidad(
  datos: DatosConformidad,
  cargarFirma: (adjuntoId: number) => Promise<ImagenConformidad>,
  logo?: ImagenConformidad
): Promise<{ pdf: jsPDF; firmasNoDisponibles: number }> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: 'Reporte de conformidad de asistencia' });
  pdf.setLineWidth(.2);
  const [primeraFecha] = datos.fechas;
  const ultimaFecha = datos.fechas[datos.fechas.length - 1];
  const firmas = new Map<number, Promise<ImagenConformidad | null>>();
  let firmasNoDisponibles = 0;
  const { jornales, diasTrabajados } = prepararJornales(datos);
  const limiteTabla = pdf.internal.pageSize.getHeight() - MARGEN;
  const bordeDerecho = MARGEN + ANCHO_TABLA;
  const anchoPersonal = ANCHO_TABLA - 18 - 32;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(CABECERA_PT);
  const nombre = pdf.splitTextToSize(datos.personal, anchoPersonal - 2);
  const altoPersonal = Math.max(5, nombre.length * ALTO_LINEA + 2);
  const inicioTabla = MARGEN + 13 + altoPersonal + ALTO_CABECERA_TABLA;
  let y = inicioTabla;

  const celda = (lineas: string[], x: number, top: number, ancho: number, alto: number) => {
    pdf.rect(x, top, ancho, alto);
    if (lineas.length) {
      const inicioTexto = top + (alto - (lineas.length - 1) * ALTO_LINEA) / 2;
      lineas.forEach((linea, i) => {
        pdf.text(linea, x + ancho / 2, inicioTexto + i * ALTO_LINEA, { align: 'center', baseline: 'middle' });
      });
    }
  };

  const dibujarImagen = (imagen: ImagenConformidad, x: number, top: number, ancho: number, alto: number) => {
    const escala = Math.min((ancho - 2) / imagen.ancho, (alto - 2) / imagen.alto);
    const w = imagen.ancho * escala;
    const h = imagen.alto * escala;
    pdf.addImage(imagen.base64, 'PNG', x + (ancho - w) / 2, top + (alto - h) / 2, w, h);
  };

  const dibujarCabecera = () => {
    if (logo) dibujarImagen(logo, MARGEN, MARGEN, 32, 9);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(TITULO_PT);
    pdf.text('REPORTE DE CONFORMIDAD DE ASISTENCIA', MARGEN + ANCHO_TABLA / 2, MARGEN + 6, { align: 'center' });
    pdf.setFontSize(CABECERA_PT);
    pdf.text('RUC: 20454826699', MARGEN, MARGEN + 11);
    pdf.text(`Período: ${formatearFecha(primeraFecha)} al ${formatearFecha(ultimaFecha)}`, bordeDerecho, MARGEN + 11, { align: 'right' });

    const topPersonal = MARGEN + 13;
    celda([String(datos.personalId ?? '—')], MARGEN, topPersonal, 18, altoPersonal);
    celda(nombre, MARGEN + 18, topPersonal, anchoPersonal, altoPersonal);
    celda([`DNI: ${datos.dni}`], bordeDerecho - 32, topPersonal, 32, altoPersonal);

    let x = MARGEN;
    const topTabla = inicioTabla - ALTO_CABECERA_TABLA;
    for (const [i, titulo] of TITULOS.entries()) {
      pdf.setFillColor(235, 242, 247);
      pdf.rect(x, topTabla, ANCHOS[i], ALTO_CABECERA_TABLA, 'F');
      celda(pdf.splitTextToSize(titulo, ANCHOS[i] - 2), x, topTabla, ANCHOS[i], ALTO_CABECERA_TABLA);
      x += ANCHOS[i];
    }
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.5);
  };

  const nuevaPagina = () => {
    pdf.addPage();
    y = inicioTabla;
    dibujarCabecera();
  };
  dibujarCabecera();

  for (const { fecha, adjunto, filas: columnas } of jornales) {
    let imagen: ImagenConformidad | null = null;
    if (adjunto) {
      let pendiente = firmas.get(adjunto.adjuntoId);
      if (!pendiente) {
        pendiente = cargarFirma(adjunto.adjuntoId).catch(() => null);
        firmas.set(adjunto.adjuntoId, pendiente);
      }
      imagen = await pendiente;
      if (!imagen) firmasNoDisponibles++;
    }

    const filas = columnas.map(valores => {
      const lineasCelda = valores.map((contenido, i) => {
        const lineas: string[] = pdf.splitTextToSize(contenido, ANCHOS[i + 1] - 2);
        return lineas.length > 31 ? [...lineas.slice(0, 30), '…'] : lineas;
      });
      return { columnas: lineasCelda, alto: Math.max(4, ...lineasCelda.map(lineas => lineas.length * ALTO_LINEA + 1.5)) };
    });

    const altoJornal = filas.reduce((suma, fila) => suma + fila.alto, 0);
    if (adjunto && altoJornal < ALTO_MINIMO_FIRMA) filas[0].alto += ALTO_MINIMO_FIRMA - altoJornal;
    const altoGrupo = filas.reduce((suma, fila) => suma + fila.alto, 0);
    if (y + altoGrupo > limiteTabla && y > inicioTabla) nuevaPagina();

    let primerBloque = true;
    let inicioBloque = y;
    const cerrarBloque = () => {
      const alto = y - inicioBloque;
      celda([formatearFecha(fecha)], MARGEN, inicioBloque, ANCHOS[0], alto);
      const xFirma = bordeDerecho - ANCHOS[7];
      celda(primerBloque && adjunto && !imagen ? ['Firma no disponible'] : [], xFirma, inicioBloque, ANCHOS[7], alto);
      if (primerBloque && imagen) dibujarImagen(imagen, xFirma, inicioBloque, ANCHOS[7], alto);
      primerBloque = false;
    };

    for (const fila of filas) {
      if (y + fila.alto > limiteTabla) {
        if (y > inicioBloque) cerrarBloque();
        nuevaPagina();
        inicioBloque = y;
      }
      let x = MARGEN + ANCHOS[0];
      for (const [i, lineas] of fila.columnas.entries()) {
        celda(lineas, x, y, ANCHOS[i + 1], fila.alto);
        x += ANCHOS[i + 1];
      }
      y += fila.alto;
    }
    cerrarBloque();
  }

  if (y + 6 > limiteTabla) nuevaPagina();
  pdf.setFontSize(7);
  pdf.text(`Días trabajados: ${diasTrabajados}`, MARGEN, y + 5);
  pdf.text('Controlado por: ____________________', MARGEN + ANCHO_TABLA / 2, y + 5, { align: 'center' });
  pdf.text('El trabajador: ____________________', bordeDerecho, y + 5, { align: 'right' });
  return { pdf, firmasNoDisponibles };
}

export function crearVistaImpresionConformidad(
  documento: Document,
  datos: DatosConformidad,
  firmas: ReadonlyMap<number, string>,
  logo?: ImagenConformidad
): HTMLImageElement[] {
  documento.title = 'Conformidad_' + datos.dni;
  const estilo = documento.createElement('style');
  estilo.textContent = `
    @page { size: A4 portrait; margin: ${MARGEN}mm; }
    body { margin: 0; font: 7pt Arial, sans-serif; color: #182638; }
    header, footer { display: flex; align-items: center; justify-content: space-between; gap: 2mm; }
    header img { width: 32mm; max-height: 9mm; object-fit: contain; }
    header, p, th { font-size: ${CABECERA_PT}pt; font-weight: bold; }
    h1 { margin: 0; font-size: ${TITULO_PT}pt; }
    p { margin: 1mm 0; }
    table { border-collapse: collapse; table-layout: fixed; width: 100%; }
    thead { display: table-header-group; }
    tbody { break-inside: avoid; }
    th, td { border: .2mm solid #324258; padding: .6mm; text-align: center;
      white-space: pre-line; overflow-wrap: anywhere; }
    th { background: #ebf2f7; print-color-adjust: exact; }
    td { font-size: 6.5pt; }
    td img { display: block; margin: auto; width: 100%; height: ${ALTO_MINIMO_FIRMA - 2}mm; object-fit: contain; }
    footer { break-inside: avoid; margin-top: 2mm; }
  `;
  documento.head.append(estilo);

  const texto = (contenedor: HTMLElement, etiqueta: string, contenido: string) => {
    const nodo = documento.createElement(etiqueta);
    nodo.textContent = contenido;
    contenedor.append(nodo);
  };
  const imagenes: HTMLImageElement[] = [];
  const agregarImagen = (contenedor: HTMLElement, url: string, alt: string) => {
    const imagen = documento.createElement('img');
    imagen.alt = alt;
    imagen.src = url;
    contenedor.append(imagen);
    imagenes.push(imagen);
  };
  const cabecera = documento.createElement('header');
  if (logo) agregarImagen(cabecera, logo.base64, 'Conveyor Belt Technology');
  texto(cabecera, 'h1', 'REPORTE DE CONFORMIDAD DE ASISTENCIA');
  texto(cabecera, 'span', 'RUC: 20454826699');
  documento.body.append(cabecera);
  texto(documento.body, 'p', `${datos.personal} · DNI: ${datos.dni} · N° ${datos.personalId ?? '—'}`);
  texto(documento.body, 'p', `Período: ${formatearFecha(datos.fechas[0])} al ${formatearFecha(datos.fechas[datos.fechas.length - 1])}`);

  const tabla = documento.createElement('table');
  const columnas = documento.createElement('colgroup');
  for (const ancho of ANCHOS) {
    const col = documento.createElement('col');
    col.style.width = `${ancho / ANCHO_TABLA * 100}%`;
    columnas.append(col);
  }
  tabla.append(columnas);
  const encabezado = tabla.createTHead().insertRow();
  TITULOS.forEach(titulo => texto(encabezado, 'th', titulo));
  const { jornales, diasTrabajados } = prepararJornales(datos);
  for (const { fecha, filas, adjunto } of jornales) {
    const grupo = tabla.createTBody();
    filas.forEach((columnas, indice) => {
      const fila = grupo.insertRow();
      if (indice === 0) {
        const dia = fila.insertCell();
        dia.rowSpan = filas.length;
        dia.textContent = formatearFecha(fecha);
      }
      columnas.forEach(valor => texto(fila, 'td', valor));
      if (indice === 0) {
        const celdaFirma = fila.insertCell();
        celdaFirma.rowSpan = filas.length;
        const url = adjunto && firmas.get(adjunto.adjuntoId);
        if (url) agregarImagen(celdaFirma, url, 'Firma de conformidad');
        else if (adjunto) celdaFirma.textContent = 'Firma no disponible';
      }
    });
  }
  documento.body.append(tabla);
  const pie = documento.createElement('footer');
  texto(pie, 'span', `Días trabajados: ${diasTrabajados}`);
  texto(pie, 'span', 'Controlado por: ____________________');
  texto(pie, 'span', 'El trabajador: ____________________');
  documento.body.append(pie);
  return imagenes;
}

export async function imprimirReporteConformidad(
  datos: DatosConformidad,
  firmas: ReadonlyMap<number, string>,
  logo?: ImagenConformidad
): Promise<void> {
  const marco = document.createElement('iframe');
  marco.title = 'Impresión del reporte de conformidad';
  marco.style.cssText = 'position:fixed;width:1px;height:1px;left:-10000px;border:0';
  document.body.append(marco);
  try {
    const ventana = marco.contentWindow;
    if (!ventana) throw new Error('No se pudo iniciar la impresión');
    const imagenes = crearVistaImpresionConformidad(ventana.document, datos, firmas, logo);
    await Promise.all(imagenes.map(imagen => imagen.decode()));
    ventana.addEventListener('afterprint', () => marco.remove(), { once: true });
    ventana.print();
  } catch (error) {
    marco.remove();
    throw error;
  }
}

export async function exportarReporteConformidad(
  datos: DatosConformidad,
  apiService: Pick<ApiService, 'obtenerAdjuntoImagen' | 'descargarAdjunto'>,
  notificar: (mensaje: string, tipo: 'error' | 'success') => void
): Promise<void> {
  const logo = await leerImagenConformidad('assets/logo-conformidad.jpg').catch(() => undefined);
  const imagenesFirma = new Map<number, string>();
  let requiereImpresion = false;
  const { pdf, firmasNoDisponibles } = await crearReporteConformidad(datos, async adjuntoId => {
    let urlFirma = '';
    let imagen;
    try {
      const url = await firstValueFrom(apiService.obtenerAdjuntoImagen(adjuntoId));
      if (typeof url !== 'string') throw new Error('El adjunto no devolvió un enlace');
      urlFirma = url.trim();
      imagen = await leerImagenConformidad(urlFirma);
    } catch {
      try {
        imagen = await leerImagenConformidad(await firstValueFrom(apiService.descargarAdjunto(adjuntoId)));
      } catch (error) {
        if (/^https?:\/\//i.test(urlFirma)) {
          // Un <img> puede mostrar la firma aunque el servidor restrinja la lectura de sus píxeles.
          const vista = new Image();
          vista.src = urlFirma;
          try {
            await vista.decode();
            imagenesFirma.set(adjuntoId, urlFirma);
            requiereImpresion = true;
          } catch {
            // La imagen tampoco se puede mostrar en el navegador.
          }
        }
        throw error;
      }
    }
    imagenesFirma.set(adjuntoId, imagen.base64);
    return imagen;
  }, logo);
  if (requiereImpresion) {
    notificar('Selecciona Guardar como PDF en la ventana de impresión.', 'success');
    await imprimirReporteConformidad(datos, imagenesFirma, logo);
    return;
  }
  const url = URL.createObjectURL(pdf.output('blob'));
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = `Conformidad_${datos.dni}_${datos.fechas[0]}_${datos.fechas[datos.fechas.length - 1]}.pdf`;
  enlace.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notificar(firmasNoDisponibles
    ? `Se descargó el reporte. No se pudieron cargar ${firmasNoDisponibles} firmas.`
    : 'Reporte de conformidad descargado', firmasNoDisponibles ? 'error' : 'success');
}

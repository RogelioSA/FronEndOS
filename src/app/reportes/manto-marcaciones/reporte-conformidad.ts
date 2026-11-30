import { jsPDF } from 'jspdf';
import { RegistroAsistenciaRangeDate } from '../../models/registro-asistencia.model';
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

interface DatosConformidad {
  personal: string;
  dni: string;
  personalId: number;
  fechas: string[];
  marcaciones: RegistroAsistenciaRangeDate[];
}

const ANCHOS = [23, 28, 28, 24, 47, 43, 41, 43];
const TITULOS = ['FECHA', 'HORA DE INGRESO', 'HORA DE SALIDA', 'TOTAL DE HORAS', 'UBICACIÓN',
  'N° DE ORDEN DE SERVICIO', 'OBSERVACIONES', 'FIRMA'];
const MARGEN = 10;
const INICIO_TABLA = 55;
const LIMITE_TABLA = 198;
const ALTO_LINEA = 3.6;

function formatearFecha(fecha: string): string {
  return fecha.split('-').reverse().join('/');
}

function horaMarcacion(marca: RegistroAsistenciaRangeDate | undefined, jornal: string): string {
  if (!marca) return '';
  const fecha = new Date(marca.fecha);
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

export async function crearReporteConformidad(
  datos: DatosConformidad,
  cargarFirma: (adjuntoId: number) => Promise<ImagenConformidad>,
  logo?: ImagenConformidad
): Promise<{ pdf: jsPDF; firmasNoDisponibles: number }> {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: 'Reporte de conformidad de asistencia' });
  pdf.setLineWidth(.2);
  const [primeraFecha] = datos.fechas;
  const ultimaFecha = datos.fechas[datos.fechas.length - 1];
  const porFecha = new Map(datos.fechas.map(fecha => [fecha, [] as RegistroAsistenciaRangeDate[]]));
  for (const registro of datos.marcaciones) {
    porFecha.get(registro.fechaJornal?.slice(0, 10))?.push(registro);
  }

  const firmas = new Map<number, Promise<ImagenConformidad | null>>();
  let firmasNoDisponibles = 0;
  let diasTrabajados = 0;
  let y = INICIO_TABLA;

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
    const escala = Math.min((ancho - 4) / imagen.ancho, (alto - 4) / imagen.alto);
    const w = imagen.ancho * escala;
    const h = imagen.alto * escala;
    pdf.addImage(imagen.base64, 'PNG', x + (ancho - w) / 2, top + (alto - h) / 2, w, h);
  };

  const dibujarCabecera = () => {
    if (logo) dibujarImagen(logo, MARGEN, 7, 72, 18);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.text('REPORTE DE CONFORMIDAD DE ASISTENCIA', 148.5, 15, { align: 'center' });
    pdf.setFontSize(9);
    pdf.text('RUC: 20454826699', MARGEN, 29);
    pdf.text(`Período: ${formatearFecha(primeraFecha)} al ${formatearFecha(ultimaFecha)}`, 287, 29, { align: 'right' });
    celda([String(datos.personalId)], MARGEN, 32, 23, 10);
    celda(pdf.splitTextToSize(datos.personal, 185), 33, 32, 190, 10);
    celda([`DNI: ${datos.dni}`], 223, 32, 64, 10);

    let x = MARGEN;
    for (const [i, titulo] of TITULOS.entries()) {
      pdf.setFillColor(235, 242, 247);
      pdf.rect(x, INICIO_TABLA - 11, ANCHOS[i], 11, 'F');
      celda(pdf.splitTextToSize(titulo, ANCHOS[i] - 3), x, INICIO_TABLA - 11, ANCHOS[i], 11);
      x += ANCHOS[i];
    }
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
  };

  const nuevaPagina = () => {
    pdf.addPage();
    y = INICIO_TABLA;
    dibujarCabecera();
  };
  dibujarCabecera();

  for (const [fecha, registros] of porFecha) {
    const tramos = emparejarMarcaciones(registros, registro =>
      String(registro.ordenTrabajo?.id ?? registro.ordenTrabajo?.nombre ?? 'OFICINA')
    );
    if (tramos.some(tramo => tramo.segundos !== null)) diasTrabajados++;

    const adjunto = registros.flatMap(registro => registro.adjuntos ?? []).find(
      firma => firma?.tipo === 3 && Number.isSafeInteger(firma.adjuntoId) && firma.adjuntoId > 0
    );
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

    const filas = (tramos.length ? tramos : [{ segundos: null }]).map(({ entrada, salida, segundos }) => {
      const marcas = [entrada, salida].filter(marca => marca !== undefined);
      const unir = (valores: (string | null | undefined)[]) => [...new Set(valores.filter(Boolean))].join('\n');
      const columnas = [
        horaMarcacion(entrada, fecha), horaMarcacion(salida, fecha), formatearDuracion(segundos),
        unir(marcas.map(marca => marca.ordenTrabajo?.descripcion)),
        unir(marcas.map(marca => marca.ordenTrabajo?.nombre)),
        unir(marcas.map(marca => marca.observacion))
      ].map((contenido, i) => {
        const lineas: string[] = pdf.splitTextToSize(contenido, ANCHOS[i + 1] - 4);
        return lineas.length > 31 ? [...lineas.slice(0, 30), '…'] : lineas;
      });
      return { columnas, alto: Math.max(8, ...columnas.map(lineas => lineas.length * ALTO_LINEA + 3)) };
    });

    const altoJornal = filas.reduce((suma, fila) => suma + fila.alto, 0);
    if (adjunto && altoJornal < 24) filas[0].alto += 24 - altoJornal;
    const altoGrupo = filas.reduce((suma, fila) => suma + fila.alto, 0);
    if (y + altoGrupo > LIMITE_TABLA && y > INICIO_TABLA) nuevaPagina();

    let primerBloque = true;
    let inicioBloque = y;
    const cerrarBloque = () => {
      const alto = y - inicioBloque;
      celda([formatearFecha(fecha)], MARGEN, inicioBloque, ANCHOS[0], alto);
      const xFirma = 287 - ANCHOS[7];
      celda(primerBloque && adjunto && !imagen ? ['Firma no disponible'] : [], xFirma, inicioBloque, ANCHOS[7], alto);
      if (primerBloque && imagen) dibujarImagen(imagen, xFirma, inicioBloque, ANCHOS[7], alto);
      primerBloque = false;
    };

    for (const fila of filas) {
      if (y + fila.alto > LIMITE_TABLA) {
        cerrarBloque();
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

  if (y + 12 > LIMITE_TABLA) nuevaPagina();
  pdf.text(`Días trabajados: ${diasTrabajados}`, MARGEN, y + 8);
  pdf.text('Controlado por: ____________________', 105, y + 8);
  pdf.text('El trabajador: ____________________', 215, y + 8);
  return { pdf, firmasNoDisponibles };
}

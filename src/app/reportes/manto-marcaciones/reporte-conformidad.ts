import * as ExcelJS from 'exceljs';
import { RegistroAsistenciaRangeDate } from '../../models/registro-asistencia.model';
import { emparejarMarcaciones } from '../../utils/tramos-asistencia';

export interface ImagenConformidad {
  base64: string;
  ancho: number;
  alto: number;
}

export async function leerImagenConformidad(url: string): Promise<ImagenConformidad> {
  const respuesta = await fetch(url);
  if (!respuesta.ok) throw new Error('No se pudo descargar la imagen');
  const imagen = await createImageBitmap(await respuesta.blob());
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

interface DatosConformidad {
  personal: string;
  dni: string;
  personalId: number;
  fechas: string[];
  marcaciones: RegistroAsistenciaRangeDate[];
}

export async function crearReporteConformidad(
  datos: DatosConformidad,
  cargarFirma: (adjuntoId: number) => Promise<ImagenConformidad>,
  logo?: ImagenConformidad
): Promise<{ libro: ExcelJS.Workbook; firmasNoDisponibles: number }> {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Conformidad', {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:8' }
  });
  const anchos = [16, 18, 18, 16, 23, 23, 30, 23];
  anchos.forEach((ancho, i) => hoja.getColumn(i + 1).width = ancho);

  const fechaUTC = (fecha: string) => new Date(`${fecha}T00:00:00Z`);
  const meses = new Intl.DateTimeFormat('es-PE', { month: 'long', timeZone: 'UTC' });
  const inicio = fechaUTC(datos.fechas[0]);
  const fin = fechaUTC(datos.fechas[datos.fechas.length - 1]);
  hoja.getCell('G1').value = 'MES';
  hoja.getCell('H1').value = [...new Set([meses.format(inicio), meses.format(fin)])].join(' - ').toUpperCase();
  hoja.getCell('G2').value = 'PERIODO';
  hoja.getCell('H2').value = [...new Set([inicio.getUTCFullYear(), fin.getUTCFullYear()])].join(' - ');
  hoja.getRow(1).height = 26;
  hoja.getRow(2).height = 21;
  if (logo) {
    hoja.addImage(libro.addImage({ base64: logo.base64, extension: 'png' }), {
      tl: { col: 0.05, row: 0.12 }, ext: { width: 190, height: 190 * logo.alto / logo.ancho }
    });
  } else {
    hoja.mergeCells('A1:F2');
    hoja.getCell('A1').value = 'CONVEYOR BELT TECHNOLOGY S.A.C.';
  }

  hoja.mergeCells('A4:B4');
  hoja.getCell('A4').value = 'RUC: 20454826699';
  hoja.mergeCells('D4:F4');
  hoja.mergeCells('D5:F5');
  hoja.mergeCells('G4:H4');
  hoja.mergeCells('G5:H5');
  hoja.getCell('C4').value = 'N°';
  hoja.getCell('D4').value = 'APELLIDOS Y NOMBRES';
  hoja.getCell('G4').value = 'DNI';
  hoja.getCell('C5').value = datos.personalId;
  hoja.getCell('D5').value = datos.personal;
  hoja.getCell('G5').value = datos.dni;

  const titulos = ['FECHA', 'HORA DE INGRESO', 'HORA DE SALIDA', 'TOTAL DE HORAS', 'UBICACIÓN',
    'N° DE ORDEN DE SERVICIO', 'OBSERVACIONES', 'FIRMA'];
  hoja.getRow(7).values = titulos;
  titulos.forEach((_, i) => hoja.mergeCells(7, i + 1, 8, i + 1));
  hoja.getRow(7).height = 22;

  const porFecha = new Map(datos.fechas.map(fecha => [fecha, [] as RegistroAsistenciaRangeDate[]]));
  for (const registro of datos.marcaciones) {
    porFecha.get(registro.fechaJornal?.slice(0, 10))?.push(registro);
  }

  const firmasPendientes = new Map<number, Promise<ImagenConformidad | null>>();
  let firmasNoDisponibles = 0;
  let diasTrabajados = 0;
  const ordenesServicio = new Map<string, string>();
  const horaExcel = (marca?: RegistroAsistenciaRangeDate) => {
    if (!marca) return null;
    const fecha = new Date(marca.fecha);
    return Number.isFinite(fecha.getTime()) ?
      new Date(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate(),
        fecha.getHours(), fecha.getMinutes(), fecha.getSeconds())) : null;
  };

  for (const [fecha, registros] of porFecha) {
    const tramos = emparejarMarcaciones(registros, registro =>
      String(registro.ordenTrabajo?.id ?? registro.ordenTrabajo?.nombre ?? 'OFICINA')
    );
    if (tramos.some(tramo => tramo.segundos !== null)) diasTrabajados++;
    const primerRenglon = hoja.rowCount + 1;
    for (const { entrada, salida, segundos } of tramos.length ? tramos : [{ segundos: null }]) {
      const marcas = [entrada, salida].filter(marca => marca !== undefined);
      const ubicaciones = marcas.flatMap(marca =>
        Number.isFinite(marca.latitud) && Number.isFinite(marca.longitud) ? [`${marca.latitud}, ${marca.longitud}`] : []);
      const ordenes = marcas.flatMap(({ ordenServicio }) => {
        const codigo = ordenServicio?.codigoOrdenInterna || ordenServicio?.codigoReferencial;
        if (!codigo) return [];
        ordenesServicio.set(codigo, ordenServicio?.descripcion ?? '');
        return [codigo];
      });
      const observaciones = marcas.flatMap(marca => marca.observacion?.trim() || []);
      const fila = hoja.addRow([
        fechaUTC(fecha), horaExcel(entrada), horaExcel(salida),
        segundos === null ? null : segundos / 86400,
        [...new Set(ubicaciones)].join('\n'), [...new Set(ordenes)].join('\n'), [...new Set(observaciones)].join('\n')
      ]);
      fila.height = ubicaciones.length > 1 || observaciones.length > 1 ? 32 : 22;
      fila.getCell(1).numFmt = 'dd/mm/yyyy';
      fila.getCell(2).numFmt = entrada?.fecha.slice(0, 10) === fecha ? 'hh:mm:ss' : 'dd/mm/yyyy hh:mm:ss';
      fila.getCell(3).numFmt = salida?.fecha.slice(0, 10) === fecha ? 'hh:mm:ss' : 'dd/mm/yyyy hh:mm:ss';
      fila.getCell(4).numFmt = '[h]:mm:ss';
    }

    const ultimoRenglon = hoja.rowCount;
    if (ultimoRenglon > primerRenglon) {
      hoja.mergeCells(primerRenglon, 1, ultimoRenglon, 1);
      hoja.mergeCells(primerRenglon, 8, ultimoRenglon, 8);
    }
    const firma = registros.flatMap(registro => registro.adjuntos ?? []).find(
      adjunto => adjunto?.tipo === 3 && Number.isSafeInteger(adjunto.adjuntoId) && adjunto.adjuntoId > 0
    );
    if (firma) {
      let pendiente = firmasPendientes.get(firma.adjuntoId);
      if (!pendiente) {
        pendiente = cargarFirma(firma.adjuntoId).catch(() => null);
        firmasPendientes.set(firma.adjuntoId, pendiente);
      }
      const imagen = await pendiente;
      if (imagen) {
        const escala = Math.min(146 / imagen.ancho, 55 / imagen.alto);
        if (ultimoRenglon - primerRenglon < 2) hoja.getRow(primerRenglon).height = 48;
        hoja.addImage(libro.addImage({ base64: imagen.base64, extension: 'png' }), {
          tl: { col: 7.06, row: primerRenglon - 0.9 },
          ext: { width: imagen.ancho * escala, height: imagen.alto * escala }
        });
      } else {
        hoja.getCell(primerRenglon, 8).value = 'Firma no disponible';
        firmasNoDisponibles++;
      }
    }
  }

  hoja.addRow([]);
  hoja.addRow(['DÍAS ACUMULADOS', null, null, 'ORDEN DE SERVICIO', null, 'OBSERVACIONES']);
  const resumen = hoja.lastRow!.number;
  hoja.mergeCells(resumen, 1, resumen, 3);
  hoja.mergeCells(resumen, 4, resumen, 5);
  hoja.mergeCells(resumen, 6, resumen, 8);
  const resumenDias = [['DÍAS DE DESCANSO', null], ['DÍAS TRABAJADOS', diasTrabajados],
    ['DÍAS QUE EL TRABAJADOR DEBE', null], ['DÍAS QUE CBT DEBE AL TRABAJADOR', null]] as const;
  const ordenes = [...ordenesServicio];
  for (let i = 0; i < Math.max(resumenDias.length, ordenes.length); i++) {
    const fila = hoja.addRow([resumenDias[i]?.[0], null, resumenDias[i]?.[1], ordenes[i]?.[1], ordenes[i]?.[0]]);
    fila.height = 28;
    hoja.mergeCells(fila.number, 1, fila.number, 2);
  }
  hoja.addRow([]);
  const pie = hoja.addRow(['CONTROLADO POR:', null, null, null, 'EL TRABAJADOR:']).number;
  hoja.mergeCells(pie, 1, pie, 4);
  hoja.mergeCells(pie, 5, pie, 8);

  hoja.eachRow((fila, numero) => {
    if (numero === 3 || numero === 6 || numero === resumen - 1 || numero === pie - 1) return;
    const encabezado = [4, 7, 8, resumen, pie].includes(numero);
    for (let i = numero < 3 && logo ? 7 : 1; i <= 8; i++) {
      const celda = fila.getCell(i);
      celda.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      celda.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
      celda.font = { name: 'Calibri', size: 10, bold: encabezado };
    }
  });

  return { libro, firmasNoDisponibles };
}

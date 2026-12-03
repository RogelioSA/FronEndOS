interface EventoAsistencia {
  id: number;
  fecha: string;
  tipoEvento: number;
}

export interface TramoAsistencia<T> {
  entrada?: T;
  salida?: T;
  fechaSalidaEfectiva?: Date;
  segundos: number | null;
}

export function emparejarMarcaciones<T extends EventoAsistencia>(
  registros: readonly T[],
  claveOrden: (registro: T) => string,
  ajustarSalidasNocturnas = false
): TramoAsistencia<T>[] {
  const tramos: TramoAsistencia<T>[] = [];
  const pendientesPorOrden = new Map<string, TramoAsistencia<T>[]>();
  const ordenados = [...registros].sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha) || a.id - b.id);

  for (const registro of ordenados) {
    if (registro.tipoEvento !== 0 && registro.tipoEvento !== 1) continue;
    const clave = claveOrden(registro);
    if (registro.tipoEvento === 0) {
      const tramo = { entrada: registro, segundos: null };
      tramos.push(tramo);
      const pendientes = pendientesPorOrden.get(clave) ?? [];
      pendientes.push(tramo);
      pendientesPorOrden.set(clave, pendientes);
    } else {
      const tramo = pendientesPorOrden.get(clave)?.shift();
      if (tramo?.entrada) {
        tramo.salida = registro;
        const diferencia = Date.parse(registro.fecha) - Date.parse(tramo.entrada.fecha);
        tramo.segundos = calcularSegundosTrabajados(diferencia);
      } else {
        tramos.push({ salida: registro, segundos: null });
      }
    }
  }
  if (!ajustarSalidasNocturnas) return tramos;

  return tramos.filter(tramo => {
    const salida = tramo.salida;
    if (tramo.entrada || !salida) return true;

    const fechaSalida = new Date(salida.fecha);
    const pendientes = pendientesPorOrden.get(claveOrden(salida)) ?? [];
    const indice = pendientes.findIndex(({ entrada }) => {
      const fechaEntrada = new Date(entrada!.fecha);
      return fechaEntrada > fechaSalida && fechaEntrada.toDateString() === fechaSalida.toDateString();
    });
    if (indice < 0) return true;

    // Algunos registros nocturnos guardan la hora de salida con la fecha del ingreso.
    const [nocturno] = pendientes.splice(indice, 1);
    fechaSalida.setDate(fechaSalida.getDate() + 1);
    nocturno.salida = salida;
    nocturno.fechaSalidaEfectiva = fechaSalida;
    nocturno.segundos = calcularSegundosTrabajados(fechaSalida.getTime() - Date.parse(nocturno.entrada!.fecha));
    return false;
  });
}

function calcularSegundosTrabajados(diferencia: number): number | null {
  if (!Number.isFinite(diferencia) || diferencia < 0) return null;
  return Math.floor(diferencia / 1000) - (diferencia > 8 * 3600 * 1000 ? 3600 : 0);
}

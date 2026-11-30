interface EventoAsistencia {
  id: number;
  fecha: string;
  tipoEvento: number;
}

export interface TramoAsistencia<T> {
  entrada?: T;
  salida?: T;
  segundos: number | null;
}

export function emparejarMarcaciones<T extends EventoAsistencia>(
  registros: readonly T[],
  claveOrden: (registro: T) => string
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
        if (Number.isFinite(diferencia) && diferencia >= 0) {
          tramo.segundos = Math.floor(diferencia / 1000) - (diferencia > 8 * 3600 * 1000 ? 3600 : 0);
        }
      } else {
        tramos.push({ salida: registro, segundos: null });
      }
    }
  }
  return tramos;
}

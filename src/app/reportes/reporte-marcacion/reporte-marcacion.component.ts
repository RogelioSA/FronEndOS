import { Component } from '@angular/core';
import { ApiService } from '../../services/api.service';
import { firstValueFrom } from 'rxjs';
import { BlockUI, NgBlockUI } from 'ng-block-ui';
import { DatePipe } from '@angular/common';
import * as ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import { jwtDecode } from 'jwt-decode';
import { extraerListaHorariosAsignados } from '../../utils/orden-trabajo-horario.utils';
import { crearReporteConformidad, imprimirReporteConformidad, leerImagenConformidad } from '../manto-marcaciones/reporte-conformidad';

interface UsuarioToken {
  cUsuario?: string;
  unique_name?: string;
  name?: string;
}

interface MarcacionPorDia {
  eventosPorTipo?: { [tipoEvento: number]: any[] };
  entrada?: string;
  salida?: string;
  salidaRefrigerio?: string;
  entradaRefrigerio?: string;
  desconocido?: string;
  tardanza?: boolean;
  datosEntrada?: any;
  datosSalida?: any;
  datosSalidaRefrigerio?: any;
  datosEntradaRefrigerio?: any;
  datosDesconocido?: any;
}

interface EmpleadoReporte {
  orden: string;
  dni: string;
  personal: string;
  personalId: number;
  ordenAsignacionId?: number;
  marcaciones: { [fecha: string]: MarcacionPorDia };
}

interface EmpleadoTareo extends EmpleadoReporte {
  fechasConCruceOrdenTrabajo: Set<string>;
  minutosConcurrenciaPorFecha: Map<string, number | null>;
}

interface DetalleMarcacion {
  id: number;
  personal: string;
  dni: string;
  fecha: string;
  fechaJornal: string;
  tipoEvento: string;
  tipoEventoCodigo: number;
  hora: string;
  esTardanza: boolean;
  diferenciaMinutos: number;
  latitud: number | null;
  longitud: number | null;
  ordenTrabajoId: number | null;
  linkGoogleMaps: string;
  personalId: number;
  empresaId: number;
  regularizado: boolean;
}

@Component({
    selector: 'app-reporte-marcacion',
    templateUrl: './reporte-marcacion.component.html',
    styleUrl: './reporte-marcacion.component.css',
    providers: [DatePipe],
    standalone: false
})
export class ReporteMarcacionComponent {

  private readonly ordenTrabajoOficinaId = 0;
  protected readonly restringirMarcacionesOficina: boolean = false;
  readonly mostrarReporteConformidad: boolean = false;
  descargandoConformidad = false;
  private readonly ordenTrabajoVacacionesId = 37;
  private readonly ordenTrabajoChileId = 53;
  private readonly codigosAusencia = new Set(['VAC', 'LIC', 'DM', 'DP']);
  private readonly codigosHorarioChile = new Set(['CHILE', 'DCHILE']);
  private horariosChile = new Map<string, string>();

  marcaciones: any[] = [];
  vacaciones = new Map<string, string>();
  personalPorId = new Map<number, any>();
  cargosPorId = new Map<number, string>();
  datosReporte: EmpleadoReporte[] = [];
  hayDatosTabla = false;
  datosAgrupados: { orden: string; empleados: EmpleadoReporte[] }[] = [];
  textoBusquedaPersonal: string = '';
  columnasdinamicas: any[] = [];
  ordenesTrabajo: { id: number; cOrdenInterna: string; adjuntoId?: number }[] = [];
  ordenTrabajoSeleccionada: number | null = null;
  eventosMarcacion = [
    { id: 0, nombre: 'Entrada' },
    { id: 1, nombre: 'Salida' },
    { id: 2, nombre: 'Salida Refrigerio' },
    { id: 3, nombre: 'Entrada Refrigerio' },
    { id: 99, nombre: 'Desconocido' }
  ];

  // Propiedades para el modal
  mostrarModal: boolean = false;
  detalleMarcacion: DetalleMarcacion | null = null;
  editandoMarcacion: boolean = false;
  guardandoMarcacion: boolean = false;
  marcacionOriginal: any | null = null;
  mostrarRegularizacionNueva: boolean = false;
  contextoRegularizacionNueva: { empleado: EmpleadoReporte; fecha: string; tipoEvento: number } | null = null;
  regularizacion = {
    jornal: '',
    evento: 0,
    ordenTrabajoId: null as number | null,
    hora: '',
    observacion: '',
  };

  rostroUrl: string | null = null;

  @BlockUI() blockUI!: NgBlockUI;

  now: Date = new Date();
  fechaInicial: any;
  fechaFinal: any;

  constructor(
    private apiService: ApiService,
    private datePipe: DatePipe
  ){
    this.establecerFechasMesActual();
  }

  establecerFechasMesActual() {
    const hoy = new Date();
    this.fechaInicial = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    this.fechaFinal = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
    this.fechaFinal.setHours(23, 59, 59, 999);
    console.log('📅 Fechas establecidas:', {
      inicio: this.fechaInicial,
      fin: this.fechaFinal
    });
  }

  async ngOnInit(): Promise<void> {
    await this.cargarOrdenesTrabajo();
  }

  async cargarOrdenesTrabajo() {
    try {
      const response = await firstValueFrom(
        this.apiService.listarOrdenTrabajoCabeceraSimplificado()
      );

      const ordenes = Array.isArray(response) ? response : response?.data ?? [];
      this.ordenesTrabajo = [
        ...(!this.restringirMarcacionesOficina ? [{
          id: this.ordenTrabajoOficinaId,
          cOrdenInterna: 'OFICINA'
        }] : []),
        ...ordenes
          .filter((ot: any) => Number(ot.estado) === 1)
          .map((ot: any) => ({
            id: ot.id,
            cOrdenInterna: `${ot.nombre} - ${ot.descripcion}`,
            adjuntoId: ot.adjuntoId
          }))
      ].sort((a, b) => a.cOrdenInterna.localeCompare(b.cOrdenInterna, 'es', { sensitivity: 'base' }));
    } catch (error) {
      console.error('❌ Error al cargar órdenes de trabajo:', error);
      this.showMessage('Error al cargar las órdenes de trabajo');
    }
  }

  private normalizarDescripcionOrdenes(marcacion: any): any {
    const descripcionOrdenServicio = this.obtenerDescripcionConValorPorDefecto(
      marcacion.ordenServicio,
      'GENERAL'
    );
    const descripcionOrdenTrabajo = this.obtenerDescripcionConValorPorDefecto(
      marcacion.ordenTrabajo,
      'OFICINA'
    );

    return {
      ...marcacion,
      ordenServicio: {
        ...(marcacion.ordenServicio ?? {}),
        descripcion: descripcionOrdenServicio,
        Descripcion: descripcionOrdenServicio
      },
      ordenTrabajo: {
        ...(marcacion.ordenTrabajo ?? {}),
        descripcion: descripcionOrdenTrabajo,
        Descripcion: descripcionOrdenTrabajo
      }
    };
  }

  private obtenerDescripcionConValorPorDefecto(orden: any, valorPorDefecto: string): string {
    const descripcion = [orden?.descripcion, orden?.Descripcion]
      .find((valor) => typeof valor === 'string' && valor.trim());

    return descripcion ?? valorPorDefecto;
  }

  async traerMarcaciones() {
    this.blockUI.start('Cargando marcaciones...');

    try {
      const fechaInicio = this.datePipe.transform(this.fechaInicial, 'yyyy-MM-dd');
      const fechaFin = this.datePipe.transform(this.fechaFinal, 'yyyy-MM-dd');

      if (!fechaInicio || !fechaFin) {
        throw new Error('Fechas inválidas');
      }

      let errorHorariosChile = false;
      const [result, horarios, horariosChile, personalDetalle, cargos] = await Promise.all([
        firstValueFrom(this.apiService.getRegistroAsistencia(fechaInicio, `${fechaFin}T23:59:59`)),
        firstValueFrom(
          this.apiService.obtenerHorariosPorOrdenYRango(
            this.ordenTrabajoVacacionesId,
            fechaInicio,
            fechaFin
          )
        ),
        firstValueFrom(
          this.apiService.obtenerHorariosPorOrdenYRango(
            this.ordenTrabajoChileId,
            fechaInicio,
            fechaFin
          )
        ).catch(error => {
          if (error?.status !== 404) {
            errorHorariosChile = true;
            console.error('Error al consultar los horarios de la OT 53:', error);
          }
          return [];
        }),
        firstValueFrom(this.apiService.getPersonalDetalle()),
        firstValueFrom(this.apiService.getCargos())
      ]);

      this.marcaciones = result.map((marcacion: any) => this.normalizarDescripcionOrdenes(marcacion));
      this.vacaciones = this.indexarHorarios(horarios, this.codigosAusencia);
      this.horariosChile = this.indexarHorarios(horariosChile, this.codigosHorarioChile);
      const listaPersonal = Array.isArray(personalDetalle) ? personalDetalle : personalDetalle?.data ?? [];
      this.personalPorId = new Map(
        listaPersonal
          .map((personal: any): [number, any] => [
            Number(personal?.persona?.id ?? personal?.personaId ?? personal?.id),
            personal
          ])
          .filter(([personalId]: [number, any]) => Number.isFinite(personalId))
      );
      const listaCargos = Array.isArray(cargos) ? cargos : cargos?.data ?? [];
      this.cargosPorId = new Map(
        listaCargos
          .map((cargo: any): [number, string] => [Number(cargo.id), String(cargo.nombre ?? '').trim()])
          .filter(([cargoId, nombre]: [number, string]) => Number.isFinite(cargoId) && !!nombre)
      );
      this.procesarDatosParaReporte();
      if (errorHorariosChile) {
        this.showMessage('Se cargaron las marcaciones, pero no se pudieron consultar los horarios de la OT 53');
      }

    } catch (error) {
      console.error('❌ Error trayendo las marcaciones:', error);
      this.showMessage('Error al cargar las marcaciones');
    } finally {
      this.blockUI.stop();
    }
  }

  procesarDatosParaReporte() {
    const fechaIni = new Date(this.fechaInicial);
    const fechaFin = new Date(this.fechaFinal);
    fechaFin.setHours(23, 59, 59, 999);

    const tiposEventoVisibles = new Set([0, 1, 99]);
    const marcacionesFiltradas = this.marcaciones.filter(m => {
      const fechaJornal = new Date(m.fecha);
      const cumpleFecha = fechaJornal >= fechaIni && fechaJornal <= fechaFin;
      const cumpleOrdenTrabajo = this.ordenTrabajoSeleccionada == null ||
        (this.ordenTrabajoSeleccionada === this.ordenTrabajoOficinaId
          ? m.ordenTrabajo?.id == null
          : m.ordenTrabajo?.id === this.ordenTrabajoSeleccionada);
      const tipoEvento = m.tipoEvento ?? 99;
      return cumpleFecha && cumpleOrdenTrabajo && tiposEventoVisibles.has(tipoEvento);
    });

    this.generarColumnasFechas();

    const empleadosMap = new Map<string, EmpleadoReporte>();

    marcacionesFiltradas.forEach(marcacion => {
      const personalId = marcacion.personalId;
      const fechaKey = this.datePipe.transform(marcacion.fechaJornal, 'yyyy-MM-dd')!;
      const ordenServicioId = marcacion.ordenServicio?.id ?? 'sinOS';
      const ordenTrabajoId = marcacion.ordenTrabajo?.id ?? 'sinOT';

      const grupoKey = `${personalId}-${ordenServicioId}-${ordenTrabajoId}`;

      if (!empleadosMap.has(grupoKey)) {
        empleadosMap.set(grupoKey, {
          orden: this.obtenerOrdenInfo(marcacion),
          dni: marcacion.persona?.documentoIdentidad || marcacion.personal?.persona?.documentoIdentidad || 'N/A',
          personal: this.obtenerNombreCompleto(marcacion.personal, marcacion.persona),
          personalId: personalId,
          marcaciones: {}
        });
      }

      const empleado = empleadosMap.get(grupoKey)!;
      if (empleado.orden === 'Sin orden vinculada') {
        empleado.orden = this.obtenerOrdenInfo(marcacion);
      }

      if (!empleado.marcaciones[fechaKey]) {
        empleado.marcaciones[fechaKey] = { eventosPorTipo: {} };
      }

      const hora = this.datePipe.transform(marcacion.fecha, 'HH:mm');
      const tipoEvento = marcacion.tipoEvento ?? 99;
      const eventosDelTipo = empleado.marcaciones[fechaKey].eventosPorTipo![tipoEvento] ?? [];
      eventosDelTipo.push(marcacion);
      eventosDelTipo.sort(
        (primera, segunda) => new Date(primera.fecha).getTime() - new Date(segunda.fecha).getTime()
      );
      empleado.marcaciones[fechaKey].eventosPorTipo![tipoEvento] = eventosDelTipo;

      switch(tipoEvento) {
        case 0:
          // Si existen varias entradas conservamos la primera del jornal.
          if (!empleado.marcaciones[fechaKey].datosEntrada ||
              new Date(marcacion.fecha).getTime() < new Date(empleado.marcaciones[fechaKey].datosEntrada.fecha).getTime()) {
            empleado.marcaciones[fechaKey].entrada = hora || '';
            empleado.marcaciones[fechaKey].tardanza = marcacion.esTardanza;
            empleado.marcaciones[fechaKey].datosEntrada = marcacion;
          }
          break;
        case 1:
          // Si existen varias salidas conservamos la última del jornal.
          if (!empleado.marcaciones[fechaKey].datosSalida ||
              new Date(marcacion.fecha).getTime() > new Date(empleado.marcaciones[fechaKey].datosSalida.fecha).getTime()) {
            empleado.marcaciones[fechaKey].salida = hora || '';
            empleado.marcaciones[fechaKey].datosSalida = marcacion;
          }
          break;
        case 99:
          empleado.marcaciones[fechaKey].desconocido = hora || '';
          empleado.marcaciones[fechaKey].datosDesconocido = marcacion;
          break;
      }
    });

    this.agregarFilasAsignacion(empleadosMap, this.ordenTrabajoVacacionesId, this.vacaciones, 'VACACIONES');

    this.datosReporte = Array.from(empleadosMap.values());
    this.agruparDatosPorOrden();
    console.log("✅ Datos procesados para reporte:", this.datosReporte);
  }

  private agregarFilasAsignacion(
    empleadosMap: Map<string, EmpleadoReporte>,
    ordenId: number,
    asignaciones: ReadonlyMap<string, string>,
    nombrePorDefecto: string
  ): void {
    const fechasConsultadas = new Set(this.columnasdinamicas.map(columna => columna.fecha));
    const nombreOrden = this.ordenesTrabajo.find(orden => orden.id === ordenId)?.cOrdenInterna ?? nombrePorDefecto;

    asignaciones.forEach((_codigo, clave) => {
      const [id, fecha] = clave.split('|');
      const personalId = Number(id);
      const claveFila = `asignacion-${ordenId}-${personalId}`;
      if (!Number.isFinite(personalId) || !fechasConsultadas.has(fecha) || empleadosMap.has(claveFila)) {
        return;
      }

      const personalDetalle = this.personalPorId.get(personalId);
      const persona = personalDetalle?.persona;
      empleadosMap.set(claveFila, {
        orden: nombreOrden,
        dni: persona?.documentoIdentidad || 'N/A',
        personal: this.obtenerNombreCompleto(personalDetalle, persona),
        personalId,
        ordenAsignacionId: ordenId,
        marcaciones: {}
      });
    });
  }

  agruparDatosPorOrden() {
    const grupos = new Map<string, EmpleadoReporte[]>();
    const filasChile = new Map<string, EmpleadoReporte>();
    this.agregarFilasAsignacion(filasChile, this.ordenTrabajoChileId, this.horariosChile, 'OT 53');
    const filasTabla = [...this.datosReporte, ...filasChile.values()];
    this.hayDatosTabla = filasTabla.length > 0;
    const terminoBusqueda = this.normalizarTextoBusqueda(this.textoBusquedaPersonal);
    const empleadosFiltrados = terminoBusqueda
      ? filasTabla.filter((empleado) =>
          this.normalizarTextoBusqueda(empleado.dni).includes(terminoBusqueda) ||
          this.normalizarTextoBusqueda(empleado.personal).includes(terminoBusqueda)
        )
      : filasTabla;

    empleadosFiltrados.forEach((empleado) => {
      const claveGrupo = this.claveGrupo(empleado);
      if (!grupos.has(claveGrupo)) {
        grupos.set(claveGrupo, []);
      }
      grupos.get(claveGrupo)!.push(empleado);
    });

    this.datosAgrupados = Array.from(grupos.values()).map((empleados) => ({
      orden: empleados[0].orden,
      empleados,
    }));
  }

  aplicarFiltroPersonal() {
    this.agruparDatosPorOrden();
  }

  private normalizarTextoBusqueda(valor: string): string {
    return (valor ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLocaleLowerCase();
  }

  generarColumnasFechas() {
    this.columnasdinamicas = [];

    const fechaIni = new Date(this.fechaInicial);
    const fechaFin = new Date(this.fechaFinal);

    let fechaActual = new Date(fechaIni);

    while (fechaActual <= fechaFin) {
      const fechaKey = this.datePipe.transform(fechaActual, 'yyyy-MM-dd')!;
      const fechaDisplay = this.datePipe.transform(fechaActual, 'dd/MM/yyyy')!;
      const diaSemana = this.obtenerDiaSemana(fechaActual);

      this.columnasdinamicas.push({
        fecha: fechaKey,
        fechaDisplay: fechaDisplay,
        diaSemana: diaSemana,
        diaSemanaCorto: this.obtenerDiaSemanaCorto(fechaActual)
      });

      fechaActual.setDate(fechaActual.getDate() + 1);
    }

    console.log("📅 Columnas generadas:", this.columnasdinamicas);
  }

  obtenerDiaSemana(fecha: Date): string {
    const dias = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
    return dias[fecha.getDay()];
  }

  obtenerDiaSemanaCorto(fecha: Date): string {
    const dias = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
    return dias[fecha.getDay()];
  }

  obtenerNombreCompleto(personal: any, persona?: any): string {
    const personaInfo = persona || personal?.persona;
    if (!personaInfo) {
      return "Sin información";
    }

    const nombres = personaInfo.nombres || "";
    const apellidoPaterno = personaInfo.apellidoPaterno || "";
    const apellidoMaterno = personaInfo.apellidoMaterno || "";

    const nombreCompleto = personaInfo.nombreCompleto || '';

    if (nombreCompleto) {
      return nombreCompleto;
    }

    return `${apellidoPaterno} ${apellidoMaterno}, ${nombres}`.trim() || "Sin nombre";
  }

  obtenerOrdenInfo(marcacion: any): string {
    if (marcacion.ordenTrabajo?.id == null && marcacion.ordenServicio?.id == null) {
      return 'OFICINA';
    }

    const codigoOrdenServicio = marcacion.ordenServicio?.codigoOrdenInterna || marcacion.ordenServicio?.codigoReferencial;
    const nombreOT = marcacion.ordenTrabajo?.nombre;
    const descripcionOT = marcacion.ordenTrabajo?.descripcion;
    const nombreOrdenTrabajo = [nombreOT, descripcionOT].filter(Boolean).join(' - ');

    const partes = [];
    if (codigoOrdenServicio) {
      partes.push(codigoOrdenServicio);
    }
    if (nombreOrdenTrabajo) {
      partes.push(nombreOrdenTrabajo);
    }

    return partes.join(' - ') || 'Sin orden vinculada';
  }

  obtenerMarcacion(empleado: EmpleadoReporte, fecha: string, tipo: 'E' | 'S'): string {
    const marcacion = empleado.marcaciones[fecha];
    if (!marcacion) return '';

    if (tipo === 'E') {
      return marcacion.entrada || '';
    } else {
      return marcacion.salida || '';
    }
  }

  obtenerMarcacionPorTipo(empleado: EmpleadoReporte, fecha: string, tipoEvento: number): string {
    const marcacion = empleado.marcaciones[fecha];
    if (!marcacion) return '';

    switch(tipoEvento) {
      case 0: return marcacion.entrada || '';
      case 1: return marcacion.salida || '';
      case 2: return marcacion.salidaRefrigerio || '';
      case 3: return marcacion.entradaRefrigerio || '';
      case 99: return marcacion.desconocido || '';
      default: return '';
    }
  }

  obtenerMarcacionesPorTipo(empleado: EmpleadoReporte, fecha: string, tipoEvento: number): any[] {
    return empleado.marcaciones[fecha]?.eventosPorTipo?.[tipoEvento] ?? [];
  }

  obtenerHoraMarcacion(marcacion: any): string {
    return this.datePipe.transform(marcacion?.fecha, 'HH:mm') || '';
  }

  obtenerHorasMarcaciones(empleado: EmpleadoReporte, fecha: string, tipoEvento: number): string {
    return this.obtenerMarcacionesPorTipo(empleado, fecha, tipoEvento)
      .map((marcacion) => this.obtenerHoraMarcacion(marcacion))
      .join(', ');
  }

  tieneHorarioAsignado(empleado: EmpleadoReporte, fecha: string): boolean {
    return !!this.obtenerCodigoAsignado(empleado, fecha);
  }

  private obtenerCodigoAsignado(empleado: EmpleadoReporte, fecha: string): string {
    const clave = this.crearClaveVacacion(empleado.personalId, fecha);
    if (empleado.ordenAsignacionId === this.ordenTrabajoChileId) {
      return this.horariosChile.get(clave) ?? '';
    }
    if (empleado.ordenAsignacionId === this.ordenTrabajoVacacionesId) {
      return this.vacaciones.get(clave) ?? '';
    }
    return '';
  }

  tieneMarcacionEnFecha(empleado: EmpleadoReporte, fecha: string): boolean {
    const marcacion = empleado.marcaciones[fecha];
    return !!marcacion && Object.keys(marcacion).some((propiedad) =>
      propiedad.startsWith('datos') && !!(marcacion as any)[propiedad]
    );
  }

  obtenerTextoCelda(empleado: EmpleadoReporte, fecha: string, tipoEvento: number): string {
    const valor = this.obtenerMarcacionPorTipo(empleado, fecha, tipoEvento);
    if (!valor && this.tieneHorarioAsignado(empleado, fecha) && !this.tieneMarcacionEnFecha(empleado, fecha) &&
        (tipoEvento === 0 || tipoEvento === 1)) {
      return this.obtenerCodigoAsignado(empleado, fecha);
    }
    return valor;
  }

  private crearClaveVacacion(personalId: number, fecha: string): string {
    const fechaNormalizada = typeof fecha === 'string' ? fecha.slice(0, 10) : '';
    return personalId && fechaNormalizada ? `${personalId}|${fechaNormalizada}` : '';
  }

  private indexarHorarios(horarios: any, codigos: ReadonlySet<string>): Map<string, string> {
    const asignaciones = extraerListaHorariosAsignados(horarios);
    return new Map(
      asignaciones
        .map((horario: any): [string, string] => [
            this.crearClaveVacacion(Number(horario?.personalId), horario?.fecha),
            String(horario?.nombreOt ?? '').trim().toUpperCase()
        ])
        .filter(([clave, codigo]: [string, string]) => !!clave && codigos.has(codigo))
    );
  }

  tieneMarcacionPorTipo(empleado: EmpleadoReporte, fecha: string, tipoEvento: number): boolean {
    const marcacion = empleado.marcaciones[fecha];
    if (!marcacion) return false;

    switch (tipoEvento) {
      case 0: return !!(marcacion.entrada || marcacion.datosEntrada);
      case 1: return !!(marcacion.salida || marcacion.datosSalida);
      case 2: return !!(marcacion.salidaRefrigerio || marcacion.datosSalidaRefrigerio);
      case 3: return !!(marcacion.entradaRefrigerio || marcacion.datosEntradaRefrigerio);
      case 99: return !!(marcacion.desconocido || marcacion.datosDesconocido);
      default: return false;
    }
  }

  esTardanza(empleado: EmpleadoReporte, fecha: string, tipoEvento: number): boolean {
    const marcacion = empleado.marcaciones[fecha];
    if (tipoEvento !== 0) return false;
    return marcacion?.tardanza || false;
  }

  abrirDetalleMarcacion(empleado: EmpleadoReporte, fecha: string, tipo: 'E' | 'S') {
    const tipoEvento = tipo === 'E' ? 0 : 1;
    this.abrirDetalleMarcacionTipo(empleado, fecha, tipoEvento);
  }

  abrirDetalleMarcacionTipo(empleado: EmpleadoReporte, fecha: string, tipoEvento: number) {
    const marcacion = empleado.marcaciones[fecha];
    if (!marcacion) return;

    let datos: any;
    switch(tipoEvento) {
      case 0: datos = marcacion.datosEntrada; break;
      case 1: datos = marcacion.datosSalida; break;
      case 2: datos = marcacion.datosSalidaRefrigerio; break;
      case 3: datos = marcacion.datosEntradaRefrigerio; break;
      case 99: datos = marcacion.datosDesconocido; break;
      default: return;
    }

    if (!datos) return;
    this.abrirDetalleDatosMarcacion(empleado, datos);
  }

  abrirDetalleDatosMarcacion(empleado: EmpleadoReporte, datos: any) {

    const tipoEventoTexto = this.obtenerTipoEventoTexto(datos.tipoEvento ?? 99);
    const tipoEventoCodigo = datos.tipoEvento ?? 99;
    const hora = this.datePipe.transform(datos.fecha, 'HH:mm:ss') || '';
    const fechaCompleta = this.datePipe.transform(datos.fecha, 'dd/MM/yyyy HH:mm:ss') || '';
    const fechaJornal = this.datePipe.transform(datos.fechaJornal, 'dd/MM/yyyy') || '';

    let linkGoogleMaps = '';
    if (datos.latitud && datos.longitud) {
      linkGoogleMaps = `https://www.google.com/maps?q=${datos.latitud},${datos.longitud}`;
    }

    this.detalleMarcacion = {
      id: Number(datos.id),
      personal: empleado.personal,
      dni: empleado.dni,
      fecha: fechaCompleta,
      fechaJornal: fechaJornal,
      tipoEvento: tipoEventoTexto,
      tipoEventoCodigo: tipoEventoCodigo,
      hora: hora,
      esTardanza: datos.esTardanza,
      diferenciaMinutos: datos.diferenciaMinutos,
      latitud: datos.latitud,
      longitud: datos.longitud,
      // Las marcaciones de oficina llegan sin una orden asociada; en el formulario
      // se representan con 0, pero el payload de edición omite ordenTrabajoId.
      ordenTrabajoId: datos.ordenTrabajo?.id ?? this.ordenTrabajoOficinaId,
      linkGoogleMaps: linkGoogleMaps,
      personalId: Number(datos.personalId ?? empleado.personalId),
      empresaId: Number(datos.empresaId ?? datos.empresa?.id ?? 0),
      regularizado: !this.tieneCoordenadas(datos.latitud, datos.longitud)
    };

    this.marcacionOriginal = datos;

    const adjuntoFoto = Array.isArray(datos.adjuntos)
      ? datos.adjuntos.find((adjunto: { tipo: number; adjuntoId: number } | null) =>
        adjunto?.tipo === 1 && Number.isSafeInteger(adjunto.adjuntoId) && adjunto.adjuntoId > 0)?.adjuntoId
      : datos.adjuntoId;
    this.cargarImagenRostro(adjuntoFoto);
    this.editandoMarcacion = false;
    this.prepararDatosRegularizacion();
    this.mostrarModal = true;

    if (datos.latitud && datos.longitud) {
      setTimeout(() => {
        this.inicializarMapa(datos.latitud, datos.longitud);
      }, 100);
    }
  }

  prepararDatosRegularizacion() {
    if (!this.detalleMarcacion) {
      return;
    }

    this.regularizacion = {
      jornal: this.convertirFechaJornalAISO(this.detalleMarcacion.fechaJornal),
      evento: this.detalleMarcacion.tipoEventoCodigo,
      ordenTrabajoId: this.detalleMarcacion.ordenTrabajoId,
      hora: this.detalleMarcacion.hora || '',
      observacion: ''
    };
  }

  iniciarRegularizacion() {
    if (!this.puedeEditarDetalleMarcacion()) {
      this.showMessage('Las marcaciones de oficina son de solo lectura');
      return;
    }

    this.editandoMarcacion = true;
    this.prepararDatosRegularizacion();
  }

  puedeEditarDetalleMarcacion(): boolean {
    return !this.restringirMarcacionesOficina
      || this.detalleMarcacion?.ordenTrabajoId !== this.ordenTrabajoOficinaId;
  }

  cancelarRegularizacion() {
    if (this.mostrarRegularizacionNueva) {
      this.cerrarRegularizacionNueva();
      return;
    }

    this.editandoMarcacion = false;
    this.prepararDatosRegularizacion();
  }

  onCellClick(empleado: EmpleadoReporte, fecha: string, tipoEvento: number) {
    const tieneMarcacion = this.tieneMarcacionPorTipo(empleado, fecha, tipoEvento);

    if (tieneMarcacion) {
      this.abrirDetalleMarcacionTipo(empleado, fecha, tipoEvento);
      return;
    }

    this.abrirRegularizacionNueva(empleado, fecha, tipoEvento);
  }

  abrirRegularizacionNueva(empleado: EmpleadoReporte, fecha: string, tipoEvento: number) {
    this.contextoRegularizacionNueva = { empleado, fecha, tipoEvento };

    const fechaDisplay = this.datePipe.transform(new Date(fecha), 'dd/MM/yyyy') || '';

    this.detalleMarcacion = {
      id: 0,
      personal: empleado.personal,
      dni: empleado.dni,
      fecha: fechaDisplay,
      fechaJornal: fechaDisplay,
      tipoEvento: this.obtenerTipoEventoTexto(tipoEvento),
      tipoEventoCodigo: tipoEvento,
      hora: '',
      esTardanza: false,
      diferenciaMinutos: 0,
      latitud: null,
      longitud: null,
      ordenTrabajoId: null,
      linkGoogleMaps: '',
      personalId: empleado.personalId,
      empresaId: Number(localStorage.getItem('empresa_id')) || 0,
      regularizado: true
    };

    this.regularizacion = {
      jornal: fecha,
      evento: tipoEvento,
      ordenTrabajoId: null,
      hora: '',
      observacion: ''
    };

    this.mostrarRegularizacionNueva = true;
  }

  cerrarRegularizacionNueva() {
    this.mostrarRegularizacionNueva = false;
    this.contextoRegularizacionNueva = null;
    this.editandoMarcacion = false;
    this.detalleMarcacion = null;
    this.regularizacion = {
      jornal: '',
      evento: 0,
      ordenTrabajoId: null,
      hora: '',
      observacion: ''
    };
  }

  async regularizarMarcacion() {
    const personalId = this.detalleMarcacion?.personalId || this.contextoRegularizacionNueva?.empleado.personalId;
    if (!personalId) {
      this.showMessage('No se pudo identificar al colaborador para regularizar');
      return;
    }

    if (!this.regularizacion.jornal || !this.regularizacion.hora) {
      this.showMessage('Ingresa la fecha y hora de la regularización');
      return;
    }

    if (this.restringirMarcacionesOficina && (
      this.regularizacion.ordenTrabajoId === this.ordenTrabajoOficinaId
      || (this.editandoMarcacion && !this.puedeEditarDetalleMarcacion())
    )) {
      this.showMessage('No se pueden agregar ni editar marcaciones de oficina');
      return;
    }

    if (this.regularizacion.ordenTrabajoId === null) {
      this.showMessage('Selecciona una orden de trabajo');
      return;
    }

    const fechaLocal = this.construirFechaHoraLocal(
      this.regularizacion.jornal,
      this.regularizacion.hora
    );
    if (!fechaLocal) {
      this.showMessage('La fecha u hora ingresada no es válida');
      return;
    }

    const payload = {
      empresaId: Number(localStorage.getItem('empresa_id')) || 0,
      personalId,
      fecha: fechaLocal,
      latitud: 0,
      longitud: 0,
      adjuntoId: 0,
      observacion: this.regularizacion.observacion.trim(),
      ...(this.regularizacion.ordenTrabajoId !== this.ordenTrabajoOficinaId && {
        ordenTrabajoId: this.regularizacion.ordenTrabajoId
      }),
      obseracion: this.regularizacion.observacion.trim(),
      eventoTipo: this.regularizacion.evento,
      tipoRegularizacion: 0
    };

    try {
      this.guardandoMarcacion = true;
      this.blockUI.start(this.editandoMarcacion ? 'Actualizando marcación...' : 'Registrando regularización...');

      let resultadoPersistencia: any;
      let registroAsistenciaId: number | null = null;
      const esEdicion = this.editandoMarcacion && !!this.detalleMarcacion;

      if (esEdicion && this.detalleMarcacion) {
        if (!Number.isFinite(this.detalleMarcacion.id) || this.detalleMarcacion.id <= 0) {
          this.showMessage('No se pudo identificar la marcación a actualizar');
          return;
        }

        registroAsistenciaId = this.detalleMarcacion.id;

        const bodyActualizacion = {
          registroAsistenciaId: this.detalleMarcacion.id,
          observacion: `actualizado ${this.obtenerNombreUsuarioToken()}`.trim(),
          ...(this.regularizacion.ordenTrabajoId !== this.ordenTrabajoOficinaId && {
            ordenTrabajoId: this.regularizacion.ordenTrabajoId
          }),
          // El backend espera la hora de pared seleccionada en Lima, sin convertirla
          // nuevamente a UTC (11:59:59 debe enviarse como 11:59:59.000Z).
          fecha: `${fechaLocal}.000Z`,
          fechaJornal: this.regularizacion.jornal,
          eventoTipo: Number(this.regularizacion.evento)
        };

        console.log(
          '📤 PUT /rrhh/RegistroAsistencia/regularizar - body:',
          JSON.stringify(bodyActualizacion, null, 2)
        );
        resultadoPersistencia = await firstValueFrom(
          this.apiService.regularizarRegistroAsistencia(bodyActualizacion)
        );
      } else {
        console.log(
          '📤 POST /rrhh/RegistroAsistencia/regularizar - body:',
          JSON.stringify(payload, null, 2)
        );
        resultadoPersistencia = await firstValueFrom(
          this.apiService.registrarMarcacionEspecifica(payload)
        );
        registroAsistenciaId = this.obtenerRegistroAsistenciaId(resultadoPersistencia);
      }
      await this.confirmarMarcacionPersistida({
        fechaJornal: this.regularizacion.jornal,
        fecha: `${fechaLocal}.000Z`,
        personalId,
        eventoTipo: Number(this.regularizacion.evento),
        registroAsistenciaId
      });

      if (this.mostrarRegularizacionNueva) {
        this.cerrarRegularizacionNueva();
      } else {
        this.editandoMarcacion = false;
        this.detalleMarcacion = null;
        this.mostrarModal = false;
      }
      this.showMessage(
        esEdicion ? 'Marcación editada correctamente' : 'Marcación regularizada correctamente',
        'success'
      );
    } catch (error) {
      console.error('❌ Error al regularizar la marcación:', error);
      this.showMessage('Error al regularizar la marcación');
    } finally {
      this.guardandoMarcacion = false;
      this.blockUI.stop();
    }
  }

  private obtenerRegistroAsistenciaId(resultado: any): number | null {
    const id = Number(
      resultado?.registroAsistenciaId ??
      resultado?.id ??
      resultado?.data?.registroAsistenciaId ??
      resultado?.data?.id
    );
    return Number.isFinite(id) && id > 0 ? id : null;
  }

  private async confirmarMarcacionPersistida(criterio: {
    fechaJornal: string;
    fecha: string;
    personalId: number;
    eventoTipo: number;
    registroAsistenciaId: number | null;
  }): Promise<void> {
    const resultadoDia = await firstValueFrom(
      this.apiService.getRegistroAsistencia(
        criterio.fechaJornal,
        `${criterio.fechaJornal}T23:59:59`
      )
    );
    const marcacionesDia = resultadoDia
      .map((marcacion) => this.normalizarDescripcionOrdenes(marcacion));

    const marcacionConfirmada = marcacionesDia.find((marcacion: any) =>
      criterio.registroAsistenciaId !== null && Number(marcacion.id) === criterio.registroAsistenciaId
    ) ?? marcacionesDia.find((marcacion: any) =>
      Number(marcacion.personalId) === criterio.personalId &&
      Number(marcacion.tipoEvento ?? 99) === criterio.eventoTipo &&
      new Date(marcacion.fecha).getTime() === new Date(criterio.fecha).getTime()
    );

    if (!marcacionConfirmada) {
      throw new Error('No se pudo confirmar la marcación persistida');
    }

    const indiceMarcacion = this.marcaciones.findIndex(
      (marcacion) => Number(marcacion.id) === Number(marcacionConfirmada.id)
    );
    if (indiceMarcacion >= 0) {
      this.marcaciones[indiceMarcacion] = marcacionConfirmada;
    } else {
      this.marcaciones.push(marcacionConfirmada);
    }
    this.procesarDatosParaReporte();
  }

  private obtenerNombreUsuarioToken(): string {
    const token = localStorage.getItem('auth_token');
    if (!token) {
      return '';
    }

    const claims = jwtDecode<UsuarioToken>(token);
    return String(claims.cUsuario ?? claims.unique_name ?? claims.name ?? '').trim();
  }

  async cargarImagenRostro(adjuntoId?: number | null) {
    this.rostroUrl = null;
    if (adjuntoId == null || !Number.isSafeInteger(adjuntoId) || adjuntoId <= 0) return;
    const marcacion = this.marcacionOriginal;

    try {
      const imagenUrl = await firstValueFrom(this.apiService.obtenerAdjuntoImagen(adjuntoId));
      if (this.marcacionOriginal === marcacion) this.rostroUrl = imagenUrl;
    } catch (error) {
      console.error('❌ Error al cargar la imagen de rostro:', error);
    }
  }

  private convertirFechaJornalAISO(fechaJornal: string): string {
    const [dia, mes, anio] = fechaJornal.split('/');
    if (!dia || !mes || !anio) {
      return '';
    }

    const diaNormalizado = dia.padStart(2, '0');
    const mesNormalizado = mes.padStart(2, '0');
    return `${anio}-${mesNormalizado}-${diaNormalizado}`;
  }

  inicializarMapa(latitud: number, longitud: number) {
    if (typeof (window as any).L === 'undefined') {
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => {
        this.crearMapa(latitud, longitud);
      };
      document.head.appendChild(script);
    } else {
      this.crearMapa(latitud, longitud);
    }
  }

  crearMapa(latitud: number, longitud: number) {
    const L = (window as any).L;

    const mapContainer = document.getElementById('mapaMarcacion');
    if (mapContainer) {
      mapContainer.innerHTML = '';
    }

    const map = L.map('mapaMarcacion').setView([latitud, longitud], 16);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19
    }).addTo(map);

    const marker = L.marker([latitud, longitud]).addTo(map);
    marker.bindPopup(`<b>Ubicación de marcación</b><br>Lat: ${latitud}<br>Lng: ${longitud}`).openPopup();

    setTimeout(() => {
      map.invalidateSize();
    }, 200);
  }

  cerrarModal() {
    this.mostrarModal = false;
    this.detalleMarcacion = null;
    this.editandoMarcacion = false;
    this.rostroUrl = null;
    this.marcacionOriginal = null;
  }

  obtenerTipoEventoTexto(tipoEvento: number): string {
    switch(tipoEvento) {
      case 0: return "Entrada";
      case 1: return "Salida";
      case 2: return "Salida Refrigerio";
      case 3: return "Entrada Refrigerio";
      case 99: return "Desconocido";
      default: return `Tipo ${tipoEvento}`;
    }
  }

  private tieneCoordenadas(latitud: unknown, longitud: unknown): boolean {
    const latitudNumerica = Number(latitud);
    const longitudNumerica = Number(longitud);
    return Number.isFinite(latitudNumerica) && Number.isFinite(longitudNumerica) &&
      latitudNumerica !== 0 && longitudNumerica !== 0;
  }

  trackByFecha(_index: number, columna: any): string {
    return columna.fecha;
  }

  readonly trackByGrupo = (_index: number, grupo: { orden: string; empleados: EmpleadoReporte[] }): string =>
    this.claveGrupo(grupo.empleados[0]);

  private claveGrupo(empleado: EmpleadoReporte): string {
    return empleado.ordenAsignacionId == null
      ? `marcaciones|${empleado.orden}`
      : `asignaciones|${empleado.ordenAsignacionId}`;
  }

  trackByEmpleado(_index: number, empleado: EmpleadoReporte): string {
    return `${empleado.personalId}-${empleado.orden}`;
  }

  trackByMarcacion(_index: number, marcacion: any): number | string {
    return marcacion.id ?? marcacion.fecha;
  }

  async buscar() {
    if (!this.fechaInicial || !this.fechaFinal) {
      this.showMessage('Selecciona ambas fechas');
      return;
    }

    if (this.fechaInicial > this.fechaFinal) {
      this.showMessage('La fecha inicial no puede ser mayor que la fecha final');
      return;
    }

    await this.traerMarcaciones();
  }

  calcularColspan(): number {
    const baseColumns = this.mostrarReporteConformidad ? 3 : 2;
    const eventColumns = 3;
    return baseColumns + (this.columnasdinamicas.length * eventColumns);
  }

  async descargarReporteConformidad(empleado: EmpleadoReporte): Promise<void> {
    if (!this.mostrarReporteConformidad || this.descargandoConformidad) return;
    const fechas = this.columnasdinamicas.map(columna => String(columna.fecha).slice(0, 10));
    const fechasConsultadas = new Set(fechas);
    const marcaciones = this.marcaciones.filter(marca =>
      marca.personalId === empleado.personalId && fechasConsultadas.has(marca.fechaJornal?.slice(0, 10))
    );
    if (!marcaciones.length) {
      this.showMessage('No hay marcaciones para descargar la conformidad');
      return;
    }

    this.descargandoConformidad = true;
    this.blockUI.start('Generando reporte de conformidad...');
    try {
      const logo = await leerImagenConformidad('assets/logo-conformidad.jpg').catch(() => undefined);
      const datos = { personal: empleado.personal, dni: empleado.dni, personalId: empleado.personalId, fechas, marcaciones };
      const imagenesFirma = new Map<number, string>();
      let requiereImpresion = false;
      const { pdf, firmasNoDisponibles } = await crearReporteConformidad(datos, async adjuntoId => {
        let urlFirma = '';
        let imagen;
        try {
          const url = await firstValueFrom(this.apiService.obtenerAdjuntoImagen(adjuntoId));
          if (typeof url !== 'string') throw new Error('El adjunto no devolvió un enlace');
          urlFirma = url.trim();
          imagen = await leerImagenConformidad(urlFirma);
        } catch {
          try {
            imagen = await leerImagenConformidad(await firstValueFrom(this.apiService.descargarAdjunto(adjuntoId)));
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
        this.showMessage('Selecciona Guardar como PDF en la ventana de impresión.', 'success');
        await imprimirReporteConformidad(datos, imagenesFirma, logo);
        return;
      }
      const url = URL.createObjectURL(pdf.output('blob'));
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `Conformidad_${empleado.dni}_${fechas[0]}_${fechas[fechas.length - 1]}.pdf`;
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.showMessage(firmasNoDisponibles
        ? `Se descargó el reporte. No se pudieron cargar ${firmasNoDisponibles} firmas.`
        : 'Reporte de conformidad descargado', firmasNoDisponibles ? 'error' : 'success');
    } catch (error) {
      console.error('Error al generar el reporte de conformidad:', error);
      this.showMessage('No se pudo generar el reporte de conformidad');
    } finally {
      this.descargandoConformidad = false;
      this.blockUI.stop();
    }
  }

  /* ================= EXPORTAR A EXCEL (XLSX básico) ================= */
  descargarExcel() {
    if (!this.datosReporte || this.datosReporte.length === 0) {
      this.showMessage('No hay datos para exportar');
      return;
    }

    try {
      this.blockUI.start('Generando Excel...');

      const datosExcel: any[] = [];

      const encabezadoFechas = ['ORDEN', 'DNI', 'PERSONAL'];
      this.columnasdinamicas.forEach(col => {
        encabezadoFechas.push(`${col.diaSemana} ${col.fechaDisplay}`);
        encabezadoFechas.push('', '');
      });
      datosExcel.push(encabezadoFechas);

      const subencabezado = ['', '', ''];
      this.columnasdinamicas.forEach(() => {
        subencabezado.push('E', 'S', 'D');
      });
      datosExcel.push(subencabezado);

      this.datosReporte.forEach(empleado => {
        const fila: any[] = [empleado.orden, empleado.dni, empleado.personal];

        this.columnasdinamicas.forEach(col => {
          fila.push(
            this.obtenerHorasMarcaciones(empleado, col.fecha, 0),
            this.obtenerHorasMarcaciones(empleado, col.fecha, 1),
            this.obtenerHorasMarcaciones(empleado, col.fecha, 99)
          );
        });

        datosExcel.push(fila);
      });

      const ws: XLSX.WorkSheet = XLSX.utils.aoa_to_sheet(datosExcel);

      const colWidths = [
        { wch: 25 },
        { wch: 12 },
        { wch: 35 }
      ];

      this.columnasdinamicas.forEach(() => {
        colWidths.push({ wch: 8 }, { wch: 8 }, { wch: 8 });
      });

      ws['!cols'] = colWidths;

      const merges: XLSX.Range[] = [];
      let colIndex = 3;

      this.columnasdinamicas.forEach(() => {
        merges.push({ s: { r: 0, c: colIndex }, e: { r: 0, c: colIndex + 2 } });
        colIndex += 3;
      });

      ws['!merges'] = merges;

      const wb: XLSX.WorkBook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Reporte Marcaciones');

      const fechaActual = this.datePipe.transform(new Date(), 'dd-MM-yyyy');
      const nombreArchivo = `Detalle_Marcaciones_${fechaActual}.xlsx`;

      XLSX.writeFile(wb, nombreArchivo);

      this.showMessage('Excel descargado correctamente');

    } catch (error) {
      console.error('❌ Error al generar Excel:', error);
      this.showMessage('Error al generar el archivo Excel');
    } finally {
      this.blockUI.stop();
    }
  }

  /* ================= DESCARGAR REPORTE FORMATO TAREO (ExcelJS con estilos) ================= */
  get puedeDescargarTareo(): boolean {
    return this.datosReporte.length > 0 || !!this.horariosChileParaTareo?.size;
  }

  private get horariosChileParaTareo(): ReadonlyMap<string, string> | undefined {
    return this.ordenTrabajoSeleccionada == null || this.ordenTrabajoSeleccionada === this.ordenTrabajoChileId
      ? this.horariosChile
      : undefined;
  }

  async descargarReporteTareo() {
    const horariosChile = this.horariosChileParaTareo;
    const empleadosTareo = this.obtenerEmpleadosTareo(horariosChile);

    if (empleadosTareo.length === 0) {
      this.showMessage('No hay datos para exportar');
      return;
    }

    try {
      this.blockUI.start('Generando reporte tareo...');

      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('Tareo', {
        views: [{ state: 'frozen', xSplit: 6, ySplit: 5 }]
      });

      const mesActual = this.datePipe.transform(this.fechaInicial, 'MMMM yyyy', 'es-PE')?.toUpperCase() || '';
      const numDias = this.columnasdinamicas.length;
      const numColsDias = numDias * 3; // L, HH, OS por día
      // Columnas fijas: Nº(1), DNI(2), APELLIDOS(3), NOMBRES(4), CARGO(5), GUARDIAS(6)
      const colInicioAdicionales = 7 + numColsDias; // 1-indexed

      // ── Estilos reutilizables ──
      const borderThin: Partial<ExcelJS.Borders> = {
        top: { style: 'thin' },
        bottom: { style: 'thin' },
        left: { style: 'thin' },
        right: { style: 'thin' },
      };

      const borderMedium: Partial<ExcelJS.Borders> = {
        top: { style: 'medium' },
        bottom: { style: 'medium' },
        left: { style: 'medium' },
        right: { style: 'medium' },
      };

      const fillTitulo: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
      const fillEncabezadoPrincipal: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B9BD5' } };
      const fillEncabezadoDias: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
      const fillEncabezadoColumnas: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF70AD47' } };
      const fillFinDeSemana: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
      const fillTotales: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };
      const fillMarcacionIncompleta: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } };
      const fillCruceOrdenTrabajo: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC000' } };

      const fontBlanco: Partial<ExcelJS.Font> = { name: 'Arial Narrow', bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      const fontTitulo: Partial<ExcelJS.Font> = { name: 'Arial Narrow', bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      const fontEncDias: Partial<ExcelJS.Font> = { name: 'Arial Narrow', bold: true, size: 9, color: { argb: 'FF000000' } };
      const fontEncCols: Partial<ExcelJS.Font> = { name: 'Arial Narrow', bold: true, size: 9, color: { argb: 'FFFFFFFF' } };

      const alignCenter: Partial<ExcelJS.Alignment> = { horizontal: 'center', vertical: 'middle' };
      const alignLeft: Partial<ExcelJS.Alignment> = { horizontal: 'left', vertical: 'middle' };

      // ── FILA 1 y 2: vacías ──
      ws.addRow([]);
      ws.addRow([]);

      // ── FILA 3: Título + días de semana + columnas adicionales ──
      const fila3Data: any[] = [`TAREO MES DE ${mesActual}`, '', '', '', '', 'GUARDIAS'];
      this.columnasdinamicas.forEach(col => {
        fila3Data.push(col.diaSemana, '', '');
      });
      fila3Data.push('TOTAL DE HORAS AL MES', 'HORAS EXTRA AL 25%', 'PAGAR', 'MOTIVO',
                     'FECHA DE INICIO', 'FECHA DE FIN', 'TOTAL DE DÍAS', 'MEDIDA', 'OBSERVACIONES');
      const row3 = ws.addRow(fila3Data);

      // Merge título A3:E3
      ws.mergeCells(3, 1, 3, 5);
      for (let c = 1; c <= 5; c++) {
        const cell = row3.getCell(c);
        cell.fill = fillTitulo;
        cell.font = fontTitulo;
        cell.alignment = alignCenter;
        cell.border = borderMedium;
      }

      // GUARDIAS (columna 6)
      const cellGuardias = row3.getCell(6);
      cellGuardias.fill = fillEncabezadoPrincipal;
      cellGuardias.font = fontBlanco;
      cellGuardias.alignment = alignCenter;
      cellGuardias.border = borderThin;

      // Merge y estilo días de semana (desde columna 7)
      for (let i = 0; i < numDias; i++) {
        const colStart = 7 + i * 3;
        const colEnd = colStart + 2;
        ws.mergeCells(3, colStart, 3, colEnd);
        for (let c = colStart; c <= colEnd; c++) {
          const cell = row3.getCell(c);
          cell.fill = fillEncabezadoDias;
          cell.font = fontEncDias;
          cell.alignment = alignCenter;
          cell.border = borderThin;
        }
      }

      // Columnas adicionales fila 3
      for (let c = colInicioAdicionales; c < colInicioAdicionales + 9; c++) {
        const cell = row3.getCell(c);
        cell.fill = fillEncabezadoPrincipal;
        cell.font = fontBlanco;
        cell.alignment = alignCenter;
        cell.border = borderThin;
      }

      // ── FILA 4: Fechas ──
      const fila4Data: any[] = ['', '', '', '', '', ''];
      this.columnasdinamicas.forEach(col => {
        fila4Data.push(col.fechaDisplay, '', '');
      });
      fila4Data.push('', '', '', '', '', '', '', '', '');
      const row4 = ws.addRow(fila4Data);

      for (let i = 0; i < numDias; i++) {
        const colStart = 7 + i * 3;
        const colEnd = colStart + 2;
        ws.mergeCells(4, colStart, 4, colEnd);
        for (let c = colStart; c <= colEnd; c++) {
          const cell = row4.getCell(c);
          cell.fill = fillEncabezadoDias;
          cell.font = fontEncDias;
          cell.alignment = alignCenter;
          cell.border = borderThin;
        }
      }

      // ── FILA 5: Encabezados (Nº, DNI, APELLIDOS, NOMBRES, CARGO, GUARDIAS, L, HH, OS...) ──
      const fila5Data: any[] = ['Nº', 'DNI', 'APELLIDOS', 'NOMBRES', 'CARGO', ''];
      this.columnasdinamicas.forEach(() => {
        fila5Data.push('L', 'HH', 'OS');
      });
      fila5Data.push('', '', '', '', '', '', '', '', '');
      const row5 = ws.addRow(fila5Data);

      for (let c = 1; c <= 6; c++) {
        const cell = row5.getCell(c);
        cell.fill = fillEncabezadoColumnas;
        cell.font = fontEncCols;
        cell.alignment = alignCenter;
        cell.border = borderThin;
      }
      for (let c = 7; c < 7 + numColsDias; c++) {
        const cell = row5.getCell(c);
        cell.fill = fillEncabezadoColumnas;
        cell.font = fontEncCols;
        cell.alignment = alignCenter;
        cell.border = borderThin;
      }

      // Todos los encabezados de las filas 3, 4 y 5 usan la tipografía solicitada,
      // incluidos los espacios que forman parte de encabezados combinados.
      [row3, row4, row5].forEach(row => {
        for (let c = 1; c < colInicioAdicionales + 9; c++) {
          const cell = row.getCell(c);
          cell.font = { ...cell.font, name: 'Arial Narrow', size: 9 };
        }
      });

      // ── FILAS DE DATOS ──
      empleadosTareo.forEach((empleado, index) => {
        const periodoVacaciones = this.obtenerPeriodoVacaciones(empleado);
        const fechaInicioVacaciones = periodoVacaciones
          ? this.formatearFechaJornal(periodoVacaciones.fechaInicio)
          : '';
        const fechaFinVacaciones = periodoVacaciones
          ? this.formatearFechaJornal(periodoVacaciones.fechaFin)
          : '';
        const totalDiasVacaciones = periodoVacaciones?.totalDias ?? '';
        const cargo = this.obtenerCargoEmpleado(empleado);

        const filaData: any[] = [
          index + 1,
          empleado.dni,
          this.obtenerApellidos(empleado.personal),
          this.obtenerNombres(empleado.personal),
          cargo,
          '.'  // GUARDIAS
        ];

        let totalMinutos = 0;
        const celdasMarcacionIncompleta: number[] = [];
        const celdasCruceOrdenTrabajo: number[] = [];

        this.columnasdinamicas.forEach((col, diaIndex) => {
          const marcacion = empleado.marcaciones[col.fecha];

          const claveHorario = this.crearClaveVacacion(empleado.personalId, col.fecha);
          const codigoHorario = this.vacaciones.get(claveHorario) ?? horariosChile?.get(claveHorario);
          const ordenesDelDia = marcacion ? this.obtenerOrdenesTareo(marcacion) : [];
          // L identifica la labor. En jornadas con varias OT se muestran todos
          // los valores, un horario asignado tiene prioridad ese día y
          // las marcaciones de oficina sin OT se identifican como OFI.
          const existeCruceOrdenTrabajo = empleado.fechasConCruceOrdenTrabajo.has(col.fecha);
          const letra = this.obtenerLaborTareo(marcacion, codigoHorario, ordenesDelDia);

          if (existeCruceOrdenTrabajo) {
            celdasCruceOrdenTrabajo.push(7 + diaIndex * 3);
          }

          let horasTexto: string | number = '';
          if (marcacion?.datosEntrada || marcacion?.datosSalida) {
            const minutosTrabajados = empleado.minutosConcurrenciaPorFecha.has(col.fecha)
              ? empleado.minutosConcurrenciaPorFecha.get(col.fecha) ?? null
              : this.calcularMinutosTareo(marcacion);
            if (minutosTrabajados === null) {
              horasTexto = -1;
              celdasMarcacionIncompleta.push(8 + diaIndex * 3);
            } else {
              horasTexto = this.minutosAHorasDecimales(minutosTrabajados);
              totalMinutos += minutosTrabajados;
            }
          }

          // OS corresponde al nombre de la Orden de Trabajo de ese mismo jornal.
          const ordenServicio = ordenesDelDia
            .map(orden => orden.nombre || orden.descripcion)
            .filter(Boolean)
            .join(' / ');

          filaData.push(letra, horasTexto, ordenServicio);
        });

        // Columnas adicionales
        // Se totalizan minutos antes de convertirlos para evitar acumular errores de redondeo diarios.
        const totalHoras = this.minutosAHorasDecimales(totalMinutos);
        const diferencialHoras = Math.round((totalHoras - 192) * 100) / 100;
        const correspondePagarHorasExtra = diferencialHoras > 0.15;
        const horasExtraDisplay = correspondePagarHorasExtra ? diferencialHoras : '';
        const textoPagar = correspondePagarHorasExtra
          ? `Pagar ${diferencialHoras} HORAS EXTRA AL 25% DEL MES DE ${mesActual}`
          : '';

        filaData.push(
          totalHoras > 0 ? totalHoras : 0,   // TOTAL HORAS
          horasExtraDisplay,                   // HORAS EXTRA
          textoPagar,                          // PAGAR
          periodoVacaciones ? 'VAC' : '',       // MOTIVO
          fechaInicioVacaciones,                // FECHA DE INICIO (primera VAC)
          fechaFinVacaciones,                   // FECHA DE FIN (última VAC)
          totalDiasVacaciones,                  // TOTAL DE DÍAS asignados con VAC
          periodoVacaciones ? 'DIAS' : '',      // MEDIDA
          ''                                   // OBSERVACIONES
        );

        const row = ws.addRow(filaData);

        celdasMarcacionIncompleta.forEach(columna => {
          const cell = row.getCell(columna);
          cell.fill = fillMarcacionIncompleta;
          cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        });

        celdasCruceOrdenTrabajo.forEach(columna => {
          const cell = row.getCell(columna);
          cell.fill = fillCruceOrdenTrabajo;
          cell.font = { bold: true, color: { argb: 'FF000000' } };
        });

        // ── Estilos fila de datos ──

        // Columnas fijas 1-6
        for (let c = 1; c <= 6; c++) {
          const cell = row.getCell(c);
          cell.border = borderThin;
          cell.alignment = (c >= 3 && c <= 5) ? alignLeft : alignCenter;
        }

        // Columnas de días (L, HH, OS)
        for (let i = 0; i < numDias; i++) {
          const colStart = 7 + i * 3;
          const esFinDeSemana = this.columnasdinamicas[i].diaSemana === 'SÁB' ||
                                this.columnasdinamicas[i].diaSemana === 'DOM';

          for (let c = colStart; c <= colStart + 2; c++) {
            const cell = row.getCell(c);
            cell.alignment = alignCenter;
            cell.border = borderThin;
            if (esFinDeSemana && cell.value !== -1) {
              cell.fill = fillFinDeSemana;
            }
          }
        }

        // Columnas adicionales (totales)
        const colPagar = colInicioAdicionales + 2;
        const colMotivo = colInicioAdicionales + 3;
        const colObservaciones = colInicioAdicionales + 8;

        for (let c = colInicioAdicionales; c <= colInicioAdicionales + 8; c++) {
          const cell = row.getCell(c);
          cell.fill = fillTotales;
          cell.border = borderThin;
          cell.font = { bold: true, size: 10 };

          if (c === colPagar || c === colMotivo || c === colObservaciones) {
            cell.alignment = alignLeft;
          } else {
            cell.alignment = alignCenter;
          }
        }

        // El contenido completo del reporte se presenta en Arial Narrow 8.
        for (let c = 1; c < colInicioAdicionales + 9; c++) {
          const cell = row.getCell(c);
          cell.font = { ...cell.font, name: 'Arial Narrow', size: 8 };
        }
      });

      // ── ANCHOS DE COLUMNA ──
      ws.getColumn(1).width = 5;    // Nº
      ws.getColumn(2).width = 12;   // DNI
      ws.getColumn(3).width = 25;   // APELLIDOS
      ws.getColumn(4).width = 25;   // NOMBRES
      ws.getColumn(5).width = 15;   // CARGO
      ws.getColumn(6).width = 10;   // GUARDIAS

      for (let i = 0; i < numDias; i++) {
        const colStart = 7 + i * 3;
        ws.getColumn(colStart).width = 8;      // L
        ws.getColumn(colStart + 1).width = 12;  // HH
        ws.getColumn(colStart + 2).width = 15;  // OS
      }

      // Anchos columnas adicionales
      const anchosAdicionales = [20, 18, 45, 20, 15, 15, 15, 10, 30];
      anchosAdicionales.forEach((ancho, idx) => {
        ws.getColumn(colInicioAdicionales + idx).width = ancho;
      });

      // ── GENERAR Y DESCARGAR ──
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });

      const fechaActual = this.datePipe.transform(new Date(), 'dd-MM-yyyy');
      const nombreArchivo = `Tareo_${mesActual}_${fechaActual}.xlsx`;

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nombreArchivo;
      a.click();
      window.URL.revokeObjectURL(url);

      this.showMessage('Reporte tareo descargado correctamente');

    } catch (error) {
      console.error('❌ Error al generar reporte tareo:', error);
      this.showMessage('Error al generar el reporte tareo');
    } finally {
      this.blockUI.stop();
    }
  }

  /* ================= MÉTODOS AUXILIARES ================= */

  private obtenerEmpleadosTareo(horariosChile: ReadonlyMap<string, string> | undefined): EmpleadoTareo[] {
    const empleados = [...this.datosReporte];
    const personalIncluido = new Set(empleados.map(empleado => empleado.personalId));
    const personalConHorarioChile = new Set<number>();
    const fechasTareo = new Set(this.columnasdinamicas.map(columna => String(columna.fecha).slice(0, 10)));
    const ordenChile = this.ordenesTrabajo.find(orden => orden.id === this.ordenTrabajoChileId)?.cOrdenInterna ?? '';

    // Las asignaciones de la OT 53 se incorporan al Excel sin crear marcaciones.
    for (const clave of horariosChile?.keys() ?? []) {
      const [id, fecha] = clave.split('|');
      const personalId = Number(id);
      if (!Number.isFinite(personalId) || !fechasTareo.has(fecha)) {
        continue;
      }
      personalConHorarioChile.add(personalId);
      if (personalIncluido.has(personalId)) {
        continue;
      }

      const personalDetalle = this.personalPorId.get(personalId);
      const persona = personalDetalle?.persona;
      empleados.push({
        orden: ordenChile,
        dni: persona?.documentoIdentidad || 'N/A',
        personal: this.obtenerNombreCompleto(personalDetalle, persona),
        personalId,
        marcaciones: {}
      });
      personalIncluido.add(personalId);
    }

    return this.unificarEmpleadosParaTareo(empleados).filter(empleado =>
      personalConHorarioChile.has(empleado.personalId) || this.obtenerPrimeraMarcacionDatos(empleado) != null
    );
  }

  /**
   * El tareo presenta una sola fila por trabajador. Las marcaciones del reporte
   * general pueden venir separadas por OS/OT, por lo que aquí se consolidan por
   * personal y se registran los jornales que contienen más de una OT.
   */
  private unificarEmpleadosParaTareo(empleados: EmpleadoReporte[]): EmpleadoTareo[] {
    const empleadosPorPersonal = new Map<number, EmpleadoTareo>();

    empleados.forEach(empleado => {
      let unificado = empleadosPorPersonal.get(empleado.personalId);
      if (!unificado) {
        unificado = {
          ...empleado,
          marcaciones: {},
          fechasConCruceOrdenTrabajo: new Set<string>(),
          minutosConcurrenciaPorFecha: new Map<string, number | null>()
        };
        empleadosPorPersonal.set(empleado.personalId, unificado);
      }

      Object.entries(empleado.marcaciones).forEach(([fecha, marcacion]) => {
        const marcacionSinOficina = this.descartarOficinaSiExisteOrdenTrabajo(marcacion);
        if (this.obtenerClavesOrdenTrabajo(marcacionSinOficina).length > 1) {
          unificado!.fechasConCruceOrdenTrabajo.add(fecha);
        }
        const existente = unificado!.marcaciones[fecha];
        if (existente) {
          const ordenesExistentes = this.obtenerClavesOrdenTrabajo(existente);
          const ordenesAdicionales = this.obtenerClavesOrdenTrabajo(marcacionSinOficina);
          const ordenes = new Set([
            ...ordenesExistentes,
            ...ordenesAdicionales
          ]);
          if (ordenes.size > 1) {
            unificado!.fechasConCruceOrdenTrabajo.add(fecha);
            this.acumularMinutosConcurrencia(
              unificado!,
              fecha,
              existente,
              marcacionSinOficina,
              ordenesAdicionales.some(orden => !ordenesExistentes.includes(orden))
            );
          }

          const existenteTieneOt = ordenesExistentes.length > 0;
          const adicionalTieneOt = ordenesAdicionales.length > 0;
          if (!existenteTieneOt && adicionalTieneOt) {
            // La marcación de OFICINA se descarta completamente: entrada,
            // salida y diferencial deben proceder de la marcación con OT.
            unificado!.marcaciones[fecha] = { ...marcacionSinOficina };
          } else if (existenteTieneOt && !adicionalTieneOt) {
            // Ya existe una marcación con OT para el jornal; no se mezcla con
            // horas de una marcación posterior de OFICINA.
            return;
          } else {
            unificado!.marcaciones[fecha] = this.combinarMarcacionesTareo(
              existente,
              marcacionSinOficina
            );
          }
        } else {
          unificado!.marcaciones[fecha] = { ...marcacionSinOficina };
        }
      });
    });

    return Array.from(empleadosPorPersonal.values());
  }

  private acumularMinutosConcurrencia(
    empleado: EmpleadoTareo,
    fecha: string,
    marcacionExistente: MarcacionPorDia,
    marcacionAdicional: MarcacionPorDia,
    esNuevaOrden: boolean
  ): void {
    const yaInicializado = empleado.minutosConcurrenciaPorFecha.has(fecha);
    const acumulado = empleado.minutosConcurrenciaPorFecha.get(fecha);
    let totalMinutos = acumulado ?? 0;
    let cantidadCompletas = yaInicializado && acumulado !== null ? 1 : 0;

    if (!yaInicializado) {
      const minutosExistentes = this.calcularMinutosTareo(marcacionExistente);
      if (minutosExistentes !== null) {
        totalMinutos += minutosExistentes;
        cantidadCompletas++;
      }
    }

    if (esNuevaOrden) {
      const minutosAdicionales = this.calcularMinutosTareo(marcacionAdicional);
      if (minutosAdicionales !== null) {
        totalMinutos += minutosAdicionales;
        cantidadCompletas++;
      }
    }

    // Una marcación incompleta se descarta de la suma. Si ninguna OT tiene
    // ingreso y salida se conserva el indicador de marcación incompleta (-1).
    empleado.minutosConcurrenciaPorFecha.set(
      fecha,
      cantidadCompletas > 0 ? totalMinutos : null
    );
  }

  private obtenerClavesOrdenTrabajo(marcacion: MarcacionPorDia): string[] {
    const datos = [
      marcacion.datosEntrada,
      marcacion.datosSalida,
      marcacion.datosSalidaRefrigerio,
      marcacion.datosEntradaRefrigerio,
      marcacion.datosDesconocido
    ].filter(Boolean);

    return Array.from(new Set(
      datos
        .filter(dato => dato?.ordenTrabajo?.id != null)
        .map(dato => String(dato.ordenTrabajo.id))
    ));
  }

  private descartarOficinaSiExisteOrdenTrabajo(marcacion: MarcacionPorDia): MarcacionPorDia {
    if (this.obtenerClavesOrdenTrabajo(marcacion).length === 0) {
      return { ...marcacion };
    }

    const resultado = {
      ...marcacion,
      eventosPorTipo: Object.fromEntries(
        Object.entries(marcacion.eventosPorTipo ?? {}).map(([tipo, eventos]) => [
          tipo,
          eventos.filter(evento => evento?.ordenTrabajo?.id != null)
        ])
      )
    };
    const tipos: Array<{
      datos: keyof MarcacionPorDia;
      hora: keyof MarcacionPorDia;
    }> = [
      { datos: 'datosEntrada', hora: 'entrada' },
      { datos: 'datosSalida', hora: 'salida' },
      { datos: 'datosSalidaRefrigerio', hora: 'salidaRefrigerio' },
      { datos: 'datosEntradaRefrigerio', hora: 'entradaRefrigerio' },
      { datos: 'datosDesconocido', hora: 'desconocido' }
    ];

    tipos.forEach(({ datos, hora }) => {
      const detalle = marcacion[datos] as any;
      if (detalle && detalle?.ordenTrabajo?.id == null) {
        (resultado as any)[datos] = undefined;
        (resultado as any)[hora] = undefined;
      }
    });

    if (!resultado.datosEntrada) {
      resultado.tardanza = false;
    }
    return resultado;
  }

  private combinarMarcacionesTareo(
    actual: MarcacionPorDia,
    adicional: MarcacionPorDia
  ): MarcacionPorDia {
    const combinado = { ...actual };
    const tipos: Array<{
      datos: keyof MarcacionPorDia;
      hora: keyof MarcacionPorDia;
      conservarUltimo: boolean;
    }> = [
      { datos: 'datosEntrada', hora: 'entrada', conservarUltimo: false },
      { datos: 'datosSalida', hora: 'salida', conservarUltimo: true },
      { datos: 'datosSalidaRefrigerio', hora: 'salidaRefrigerio', conservarUltimo: false },
      { datos: 'datosEntradaRefrigerio', hora: 'entradaRefrigerio', conservarUltimo: true },
      { datos: 'datosDesconocido', hora: 'desconocido', conservarUltimo: false }
    ];

    tipos.forEach(({ datos, hora, conservarUltimo }) => {
      const datoActual = actual[datos] as any;
      const datoAdicional = adicional[datos] as any;
      if (!datoAdicional) return;

      const debeReemplazar = !datoActual || (conservarUltimo
        ? new Date(datoAdicional.fecha).getTime() > new Date(datoActual.fecha).getTime()
        : new Date(datoAdicional.fecha).getTime() < new Date(datoActual.fecha).getTime());

      if (debeReemplazar) {
        (combinado as any)[datos] = datoAdicional;
        (combinado as any)[hora] = adicional[hora];
      }
    });

    const tiposEventos = new Set([
      ...Object.keys(actual.eventosPorTipo ?? {}),
      ...Object.keys(adicional.eventosPorTipo ?? {})
    ]);
    combinado.eventosPorTipo = {};
    tiposEventos.forEach(tipo => {
      combinado.eventosPorTipo![Number(tipo)] = [
        ...(actual.eventosPorTipo?.[Number(tipo)] ?? []),
        ...(adicional.eventosPorTipo?.[Number(tipo)] ?? [])
      ].sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime());
    });

    combinado.tardanza = combinado.tardanza || adicional.tardanza;
    return combinado;
  }

  private obtenerOrdenesTareo(marcacion: MarcacionPorDia): Array<{ descripcion: string; nombre: string }> {
    const eventos = Object.values(marcacion.eventosPorTipo ?? {}).flat();
    const datos = eventos.length > 0 ? eventos : [this.obtenerDatosMarcacion(marcacion)].filter(Boolean);
    const ordenes = new Map<string, { descripcion: string; nombre: string }>();

    datos.forEach((dato: any) => {
      const orden = dato?.ordenTrabajo;
      if (!orden || orden.id == null) return;
      const descripcion = String(orden.descripcion ?? orden.Descripcion ?? '').trim();
      const nombre = String(orden.nombre ?? '').trim();
      ordenes.set(String(orden.id), { descripcion, nombre });
    });

    return Array.from(ordenes.values());
  }

  private esMarcacionOficina(marcacion?: MarcacionPorDia): boolean {
    if (!marcacion) return false;

    const eventos = Object.values(marcacion.eventosPorTipo ?? {}).flat();
    const datos = eventos.length > 0
      ? eventos
      : [this.obtenerDatosMarcacion(marcacion)].filter(Boolean);

    return datos.some((dato: any) => dato?.ordenTrabajo?.id == null);
  }

  private obtenerLaborTareo(
    marcacion: MarcacionPorDia | undefined,
    codigoHorario: string | undefined,
    ordenes: Array<{ descripcion: string; nombre: string }>
  ): string {
    if (codigoHorario) return codigoHorario;

    const labores = ordenes
      .map(orden => orden.descripcion.slice(0, 5))
      .filter(Boolean)
      .join(' / ');

    return labores || (this.esMarcacionOficina(marcacion) ? 'OFI' : '');
  }

  /**
   * Obtiene los datos crudos de la primera marcación disponible del empleado
   * para extraer información de ordenTrabajo y ordenServicio.
   */
  obtenerPrimeraMarcacionDatos(empleado: EmpleadoReporte): any | null {
    for (const fecha of Object.keys(empleado.marcaciones)) {
      const datos = this.obtenerDatosMarcacion(empleado.marcaciones[fecha]);
      if (datos) return datos;
    }
    return null;
  }

  obtenerCargoEmpleado(empleado: EmpleadoReporte): string {
    const marcacion = this.obtenerPrimeraMarcacionDatos(empleado);
    const cargoId = Number(marcacion?.personalCargoExterno?.cargoId);
    return Number.isFinite(cargoId) ? this.cargosPorId.get(cargoId) ?? '' : '';
  }

  obtenerPeriodoMarcaciones(empleado: EmpleadoReporte): {
    fechaInicio: string;
    fechaFin: string;
    totalDias: number;
  } | null {
    const fechas = Object.entries(empleado.marcaciones)
      .filter(([, marcacion]) => this.obtenerDatosMarcacion(marcacion) !== null)
      .map(([fecha]) => fecha)
      .sort();

    if (fechas.length === 0) {
      return null;
    }

    const fechaInicio = fechas[0];
    const fechaFin = fechas[fechas.length - 1];
    const inicioUtc = this.fechaJornalAUtc(fechaInicio);
    const finUtc = this.fechaJornalAUtc(fechaFin);

    return {
      fechaInicio,
      fechaFin,
      totalDias: Math.floor((finUtc - inicioUtc) / (1000 * 60 * 60 * 24)) + 1
    };
  }

  private obtenerPeriodoVacaciones(empleado: EmpleadoReporte): {
    fechaInicio: string;
    fechaFin: string;
    totalDias: number;
  } | null {
    const fechasVacaciones = this.columnasdinamicas
      .map(columna => String(columna.fecha).slice(0, 10))
      .filter(fecha =>
        this.vacaciones.get(this.crearClaveVacacion(empleado.personalId, fecha)) === 'VAC'
      )
      .sort();

    if (fechasVacaciones.length === 0) {
      return null;
    }

    return {
      fechaInicio: fechasVacaciones[0],
      fechaFin: fechasVacaciones[fechasVacaciones.length - 1],
      totalDias: fechasVacaciones.length
    };
  }

  private obtenerDatosMarcacion(marcacion: MarcacionPorDia): any | null {
    return marcacion.datosEntrada || marcacion.datosSalida || marcacion.datosSalidaRefrigerio
      || marcacion.datosEntradaRefrigerio || marcacion.datosDesconocido || null;
  }

  private fechaJornalAUtc(fecha: string): number {
    const [anio, mes, dia] = fecha.split('-').map(Number);
    return Date.UTC(anio, mes - 1, dia);
  }

  private formatearFechaJornal(fecha: string): string {
    const [anio, mes, dia] = fecha.split('-');
    return `${dia}/${mes}/${anio}`;
  }

  numeroALetraColumna(num: number): string {
    let letra = '';
    while (num >= 0) {
      letra = String.fromCharCode((num % 26) + 65) + letra;
      num = Math.floor(num / 26) - 1;
    }
    return letra;
  }

  obtenerApellidos(nombreCompleto: string): string {
    const partes = nombreCompleto.split(',');
    return partes[0]?.trim() || '';
  }

  obtenerNombres(nombreCompleto: string): string {
    const partes = nombreCompleto.split(',');
    return partes[1]?.trim() || '';
  }

  obtenerLetraPorOrden(orden: string): string {
    if (orden.includes('SMCV')) return 'SMCV';
    if (orden.includes('CHILE')) return 'CHILE';
    if (orden.includes('EIMISA')) return 'EIMISA';

    const match = orden.match(/[A-Z]{2,}/);
    return match ? match[0] : '';
  }

  calcularHorasTrabajadas(entrada: string, salida: string): string {
    try {
      const [hE, mE] = entrada.split(':').map(Number);
      const [hS, mS] = salida.split(':').map(Number);

      const minutosEntrada = hE * 60 + mE;
      const minutosSalida = hS * 60 + mS;

      let diferenciaMinutos = minutosSalida - minutosEntrada;

      if (diferenciaMinutos < 0) {
        diferenciaMinutos += 24 * 60;
      }

      const horas = Math.floor(diferenciaMinutos / 60);
      const minutos = diferenciaMinutos % 60;

      return minutos > 0 ? `${horas}.${(minutos / 60).toFixed(1).split('.')[1]}` : `${horas}`;

    } catch (error) {
      return '';
    }
  }

  calcularHorasNumerico(entrada: string, salida: string): number {
    try {
      const [hE, mE] = entrada.split(':').map(Number);
      const [hS, mS] = salida.split(':').map(Number);

      const minutosEntrada = hE * 60 + mE;
      const minutosSalida = hS * 60 + mS;

      let diferenciaMinutos = minutosSalida - minutosEntrada;

      if (diferenciaMinutos < 0) {
        diferenciaMinutos += 24 * 60;
      }

      const horas = diferenciaMinutos / 60;

      return Math.round(horas * 100) / 100;

    } catch (error) {
      return 0;
    }
  }

  /**
   * Calcula los minutos de HH usando exclusivamente el par entrada/salida del
   * mismo grupo (personal, fecha jornal, OS y OT). El agrupamiento se realiza
   * en procesarDatosParaReporte antes de llegar a este método.
   */
  calcularMinutosTareo(marcacion: MarcacionPorDia): number | null {
    const entradas = marcacion.eventosPorTipo?.[0] ?? [];
    const salidas = marcacion.eventosPorTipo?.[1] ?? [];

    if (entradas.length > 0 || salidas.length > 0) {
      if (entradas.length !== salidas.length || entradas.length === 0) {
        return null;
      }

      let totalMinutos = 0;
      for (let indice = 0; indice < entradas.length; indice++) {
        const minutosTurno = this.calcularMinutosEntreMarcaciones(entradas[indice], salidas[indice]);
        if (minutosTurno === null) return null;
        totalMinutos += minutosTurno;
      }
      return totalMinutos;
    }

    const entrada = marcacion.datosEntrada;
    const salida = marcacion.datosSalida;

    if (!entrada?.fecha || !salida?.fecha) {
      return null;
    }

    return this.calcularMinutosEntreMarcaciones(entrada, salida);
  }

  private calcularMinutosEntreMarcaciones(entrada: any, salida: any): number | null {
    const fechaEntrada = new Date(entrada.fecha).getTime();
    const fechaSalida = new Date(salida.fecha).getTime();
    const minutosDescanso = Number(entrada.minutosDescanso ?? salida.minutosDescanso ?? 0);

    if (!Number.isFinite(fechaEntrada) || !Number.isFinite(fechaSalida) ||
        !Number.isFinite(minutosDescanso)) {
      return null;
    }

    const diferenciaMinutos = (fechaSalida - fechaEntrada) / (1000 * 60) - minutosDescanso;
    return diferenciaMinutos >= 0 ? diferenciaMinutos : null;
  }

  private minutosAHorasDecimales(minutos: number): number {
    return Math.round((minutos / 60) * 100) / 100;
  }

  obtenerCodigoOrdenServicio(orden: string): string {
    const matchOS = orden.match(/OS[A-Z0-9]+/);
    if (matchOS) return matchOS[0];

    const matchNumerico = orden.match(/\d{10,}/);
    if (matchNumerico) return matchNumerico[0];

    return '';
  }

  showMessage(message: string, type: 'error' | 'success' = 'error') {
    const messageBox = document.getElementById('messageBox');
    if (messageBox) {
      messageBox.innerText = message;
      messageBox.className = `message-box message-box-${type}`;
      messageBox.style.display = 'block';
      setTimeout(() => {
        messageBox.style.display = 'none';
      }, 3000);
    }
  }

  private construirFechaHoraLocal(jornal: string, hora: string): string | null {
    const fecha = new Date(`${jornal}T${hora}`);
    if (Number.isNaN(fecha.getTime())) {
      return null;
    }

    const year = fecha.getFullYear();
    const month = String(fecha.getMonth() + 1).padStart(2, '0');
    const day = String(fecha.getDate()).padStart(2, '0');
    const hours = String(fecha.getHours()).padStart(2, '0');
    const minutes = String(fecha.getMinutes()).padStart(2, '0');
    const seconds = String(fecha.getSeconds()).padStart(2, '0');

    return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
  }
}

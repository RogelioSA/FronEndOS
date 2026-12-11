import '@angular/common/locales/global/es-PE';
import { DatePipe } from '@angular/common';
import { Workbook } from 'exceljs';
import { of, throwError } from 'rxjs';

import { ReporteMarcacionComponent } from './reporte-marcacion.component';
import { MantoMarcacionesComponent } from '../manto-marcaciones/manto-marcaciones.component';

describe('Formato regional de marcaciones', () => {
  it('conserva la fecha de jornal y la hora de 24 horas con la misma zona horaria', () => {
    const fecha = new Date(2026, 10, 26, 18, 56, 50);
    const peru = new DatePipe('es-PE');
    const anterior = new DatePipe('en-US');

    expect(peru.transform(fecha, 'yyyy-MM-dd')).toBe('2026-11-26');
    expect(peru.transform(fecha, 'HH:mm:ss')).toBe('18:56:50');
    expect(peru.transform('2026-11-27T01:15:00Z', 'dd/MM/yyyy HH:mm:ss'))
      .toBe(anterior.transform('2026-11-27T01:15:00Z', 'dd/MM/yyyy HH:mm:ss'));
    expect(peru.transform(fecha, 'MMMM yyyy')).toBe('noviembre 2026');
  });
});

describe('ReporteMarcacionComponent', () => {
  let component: ReporteMarcacionComponent;
  let apiService: jasmine.SpyObj<any>;

  beforeEach(() => {
    apiService = jasmine.createSpyObj('ApiService', [
      'regularizarRegistroAsistencia',
      'registrarMarcacionEspecifica',
      'getRegistroAsistencia',
      'obtenerAdjuntoImagen',
      'listarOrdenTrabajoCabeceraSimplificado'
    ]);
    apiService.regularizarRegistroAsistencia.and.returnValue(of({}));
    apiService.registrarMarcacionEspecifica.and.returnValue(of({ id: 201 }));
    apiService.getRegistroAsistencia.and.returnValue(of([]));
    apiService.obtenerAdjuntoImagen.and.returnValue(of('foto.jpg'));
    apiService.listarOrdenTrabajoCabeceraSimplificado.and.returnValue(of([]));
    localStorage.setItem('auth_token', 'eyJhbGciOiJub25lIn0.eyJjVXN1YXJpbyI6ImpwZXJleiJ9.');

    component = new ReporteMarcacionComponent(apiService, new DatePipe('es-PE'));
    component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
    spyOn(component, 'traerMarcaciones').and.resolveTo();
  });

  it('no consulta marcaciones automáticamente al iniciar', async () => {
    await component.ngOnInit();

    expect(component.traerMarcaciones).not.toHaveBeenCalled();
  });

  it('mantiene OFICINA disponible cuando se usa el reporte original directamente', async () => {
    apiService.listarOrdenTrabajoCabeceraSimplificado.and.returnValue(of([
      { id: 24, estado: 1, nombre: 'OT 24', descripcion: 'Servicio' }
    ]));

    await component.cargarOrdenesTrabajo();

    expect(component.ordenesTrabajo).toEqual(jasmine.arrayContaining([
      jasmine.objectContaining({ id: 0, cOrdenInterna: 'OFICINA' }),
      jasmine.objectContaining({ id: 24, cOrdenInterna: 'OT 24 - Servicio' })
    ]));
  });

  it('regulariza la marcación con la orden seleccionada y el usuario del token', async () => {
    component.abrirDetalleDatosMarcacion(
      { personal: 'Ana Pérez', dni: '12345678', personalId: 15 } as any,
      {
        id: 199,
        empresaId: 2,
        personalId: 15,
        fecha: '2026-09-11T17:46:24.037Z',
        fechaJornal: '2026-09-11',
        tipoEvento: 99,
        esTardanza: true,
        diferenciaMinutos: 12,
        latitud: -12.04,
        longitud: -77.03,
        adjuntoId: 8
      }
    );
    component.iniciarRegularizacion();
    component.regularizacion.evento = 0;
    component.regularizacion.hora = '08:15:30';
    component.regularizacion.ordenTrabajoId = 24;
    apiService.getRegistroAsistencia.and.returnValue(of([{
      id: 199,
      personalId: 15,
      fecha: '2026-09-11T08:15:30.000Z',
      fechaJornal: '2026-09-11',
      tipoEvento: 0,
      ordenTrabajo: { id: 24, descripcion: 'OT 24' }
    }]));

    await component.regularizarMarcacion();

    expect(apiService.regularizarRegistroAsistencia).toHaveBeenCalledWith({
      registroAsistenciaId: 199,
      observacion: 'actualizado jperez',
      ordenTrabajoId: 24,
      fecha: '2026-09-11T08:15:30.000Z',
      fechaJornal: '2026-09-11',
      eventoTipo: 0
    });
    expect(apiService.registrarMarcacionEspecifica).not.toHaveBeenCalled();
  });

  it('omite la orden de trabajo al editar una marcación de oficina', async () => {
    component.marcaciones = [{
      id: 50,
      personalId: 20,
      fecha: '2026-09-10T08:00:00.000Z',
      fechaJornal: '2026-09-10',
      tipoEvento: 0
    }];
    component.abrirDetalleDatosMarcacion(
      { personal: 'Ana Pérez', dni: '12345678', personalId: 15 } as any,
      {
        id: 200,
        empresaId: 2,
        personalId: 15,
        fecha: '2026-09-11T17:46:24.037Z',
        fechaJornal: '2026-09-11',
        tipoEvento: 1,
        ordenTrabajo: null,
        adjuntoId: 8
      }
    );
    component.iniciarRegularizacion();
    component.regularizacion.hora = '17:30:00';
    apiService.getRegistroAsistencia.and.returnValue(of([{
      id: 200,
      personalId: 15,
      fecha: '2026-09-11T17:30:00.000Z',
      fechaJornal: '2026-09-11',
      tipoEvento: 1,
      ordenTrabajo: null
    }]));

    expect(component.regularizacion.ordenTrabajoId).toBe(0);

    await component.regularizarMarcacion();

    const body = apiService.regularizarRegistroAsistencia.calls.mostRecent().args[0];
    expect(body.registroAsistenciaId).toBe(200);
    expect(body.ordenTrabajoId).toBeUndefined();
    expect(apiService.getRegistroAsistencia).toHaveBeenCalledWith(
      '2026-09-11',
      '2026-09-11T23:59:59'
    );
    expect(component.marcaciones.map((marcacion) => marcacion.id)).toEqual([50, 200]);
    expect(component.traerMarcaciones).not.toHaveBeenCalled();
  });

  it('omite la orden de trabajo al crear una marcación de oficina', async () => {
    localStorage.setItem('empresa_id', '1');
    component.abrirRegularizacionNueva(
      { personal: 'Ana Pérez', dni: '12345678', personalId: 113 } as any,
      '2026-09-28',
      1
    );
    component.regularizacion.hora = '18:00:00';
    component.regularizacion.ordenTrabajoId = 0;
    component.regularizacion.observacion = 'REGULARIZADO';
    apiService.getRegistroAsistencia.and.returnValue(of([{
      id: 201,
      personalId: 113,
      fecha: '2026-09-28T18:00:00.000Z',
      fechaJornal: '2026-09-28',
      tipoEvento: 1,
      ordenTrabajo: null
    }]));

    await component.regularizarMarcacion();

    expect(apiService.registrarMarcacionEspecifica).toHaveBeenCalledWith({
      empresaId: 1,
      personalId: 113,
      fecha: '2026-09-28T18:00:00',
      latitud: 0,
      longitud: 0,
      adjuntoId: 0,
      observacion: 'REGULARIZADO',
      obseracion: 'REGULARIZADO',
      eventoTipo: 1,
      tipoRegularizacion: 0
    });
    expect(apiService.regularizarRegistroAsistencia).not.toHaveBeenCalled();
  });

  it('muestra OFI en la labor del tareo para una marcación sin orden de trabajo', () => {
    const marcacion = {
      eventosPorTipo: {
        0: [{ ordenTrabajo: null }],
        1: [{ ordenTrabajo: null }]
      }
    };

    expect((component as any).obtenerLaborTareo(marcacion, undefined, [])).toBe('OFI');
    expect((component as any).obtenerLaborTareo(marcacion, 'VAC', [])).toBe('VAC');
  });
});

describe('MantoMarcacionesComponent', () => {
  let component: MantoMarcacionesComponent;
  let apiService: jasmine.SpyObj<any>;

  beforeEach(() => {
    apiService = jasmine.createSpyObj('ApiService', [
      'listarOrdenTrabajoCabeceraSimplificado',
      'obtenerAdjuntoImagen'
    ]);
    apiService.listarOrdenTrabajoCabeceraSimplificado.and.returnValue(of([
      { id: 24, estado: 1, nombre: 'OT 24', descripcion: 'Servicio' }
    ]));
    apiService.obtenerAdjuntoImagen.and.returnValue(of('foto.jpg'));
    component = new MantoMarcacionesComponent(apiService, new DatePipe('es-PE'));
  });

  it('excluye OFICINA sin eliminar las órdenes de trabajo seleccionables', async () => {
    await component.cargarOrdenesTrabajo();

    expect(component.ordenesTrabajo).toEqual([
      jasmine.objectContaining({ id: 24, cOrdenInterna: 'OT 24 - Servicio' })
    ]);
    expect(component.ordenesTrabajo.some((orden) => orden.id === 0)).toBeFalse();
  });

  it('permite visualizar una marcación de oficina pero no editarla', () => {
    component.abrirDetalleDatosMarcacion(
      { personal: 'Ana Pérez', dni: '12345678', personalId: 15 } as any,
      {
        id: 200,
        empresaId: 2,
        personalId: 15,
        fecha: '2026-09-11T17:46:24.037Z',
        fechaJornal: '2026-09-11',
        tipoEvento: 1,
        ordenTrabajo: null,
        adjuntoId: 8
      }
    );

    expect(component.mostrarModal).toBeTrue();
    expect(component.detalleMarcacion?.ordenTrabajoId).toBe(0);
    expect(component.puedeEditarDetalleMarcacion()).toBeFalse();

    component.iniciarRegularizacion();

    expect(component.editandoMarcacion).toBeFalse();
  });

  it('conserva la edición para marcaciones con orden de trabajo', () => {
    component.abrirDetalleDatosMarcacion(
      { personal: 'Ana Pérez', dni: '12345678', personalId: 15 } as any,
      {
        id: 201,
        empresaId: 2,
        personalId: 15,
        fecha: '2026-09-11T08:00:00.000Z',
        fechaJornal: '2026-09-11',
        tipoEvento: 0,
        ordenTrabajo: { id: 24 },
        adjuntoId: 8
      }
    );

    expect(component.puedeEditarDetalleMarcacion()).toBeTrue();

    component.iniciarRegularizacion();

    expect(component.editandoMarcacion).toBeTrue();
  });

  it('hereda OFI para la labor del tareo en marcaciones de oficina', () => {
    const marcacion = {
      datosEntrada: { ordenTrabajo: null }
    };

    expect((component as any).obtenerLaborTareo(marcacion, undefined, [])).toBe('OFI');
  });
});

describe('Reportes con horarios de la OT 53', () => {
  for (const TipoComponente of [ReporteMarcacionComponent, MantoMarcacionesComponent]) {
    it(`muestra y exporta CHILE y DCHILE sin marcaciones en ${TipoComponente.name}`, async () => {
      const api = jasmine.createSpyObj('ApiService', [
        'getRegistroAsistencia', 'obtenerHorariosPorOrdenYRango', 'getPersonalDetalle', 'getCargos'
      ]);
      api.getRegistroAsistencia.and.returnValue(of([]));
      api.getPersonalDetalle.and.returnValue(of([
        { persona: { id: 15, documentoIdentidad: '12345678' } }
      ]));
      api.getCargos.and.returnValue(of([]));
      api.obtenerHorariosPorOrdenYRango.and.callFake((ordenId: number) => ordenId === 53 ? of({
        items: [
          { personalId: '15', fecha: '2026-09-01', nombreOt: ' chile ' },
          { personalId: 15, fecha: '2026-09-02', nombreOt: 'DCHILE' },
          { personalId: 17, fecha: '2026-08-31', nombreOt: 'CHILE' },
          null
        ]
      }) : of({
        data: [
          { personalId: 16, fecha: '2026-09-01', nombreOt: 'LIC' }
        ]
      }));
      const component = new TipoComponente(api, new DatePipe('en-US'));
      component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
      component.fechaInicial = new Date(2026, 8, 1);
      component.fechaFinal = new Date(2026, 8, 2);
      const descarga = spyOn(URL, 'createObjectURL').and.callThrough();
      spyOn(HTMLAnchorElement.prototype, 'click');

      await component.traerMarcaciones();
      expect(api.obtenerHorariosPorOrdenYRango).toHaveBeenCalledWith(37, '2026-09-01', '2026-09-02');
      expect(api.obtenerHorariosPorOrdenYRango).toHaveBeenCalledWith(53, '2026-09-01', '2026-09-02');
      expect(component.datosReporte.map(empleado => empleado.personalId)).toEqual([16]);

      const grupoChile = component.datosAgrupados.find(grupo => grupo.orden === 'OT 53')!;
      expect(grupoChile.empleados.map(empleado => empleado.personalId)).toEqual([15]);
      const empleadoChile = grupoChile.empleados[0];
      expect(component.obtenerTextoCelda(empleadoChile, '2026-09-01', 0)).toBe('CHILE');
      expect(component.obtenerTextoCelda(empleadoChile, '2026-09-02', 1)).toBe('DCHILE');
      const empleadoAusencia = component.datosReporte[0];
      expect(component.obtenerTextoCelda(empleadoAusencia, '2026-09-01', 0)).toBe('LIC');
      expect(component.obtenerTextoCelda(empleadoAusencia, '2026-09-02', 1)).toBe('');

      component.datosReporte = [];
      component.ordenTrabajoSeleccionada = 53;
      expect(component.puedeDescargarTareo).toBeTrue();
      await component.descargarReporteTareo();
      expect(descarga).toHaveBeenCalledTimes(1);
      const archivo = descarga.calls.mostRecent().args[0] as Blob;
      const libro = new Workbook();
      await libro.xlsx.load(await archivo.arrayBuffer());
      const hoja = libro.getWorksheet('Tareo')!;
      expect(hoja.rowCount).toBe(6);
      const fila = hoja.getRow(6);
      expect(fila.getCell('B').value).toBe('12345678');
      expect(fila.getCell('G').value).toBe('CHILE');
      expect(fila.getCell('J').value).toBe('DCHILE');
      for (const columna of ['H', 'I', 'K', 'L', 'P']) {
        expect(fila.getCell(columna).value).toBe('');
      }
      expect(fila.getCell('M').value).toBe(0);

      component.ordenTrabajoSeleccionada = 37;
      expect(component.puedeDescargarTareo).toBeFalse();
      await component.descargarReporteTareo();
      expect(descarga).toHaveBeenCalledTimes(1);
    });

    it(`conserva la OT 37 cuando falla la consulta de la OT 53 en ${TipoComponente.name}`, async () => {
      const api = jasmine.createSpyObj('ApiService', [
        'getRegistroAsistencia', 'obtenerHorariosPorOrdenYRango', 'getPersonalDetalle', 'getCargos'
      ]);
      api.getRegistroAsistencia.and.returnValue(of([{
        personalId: 18,
        fecha: '2026-09-01T15:00:00',
        fechaJornal: '2026-09-01',
        tipoEvento: 0
      }]));
      api.getPersonalDetalle.and.returnValue(of([]));
      api.getCargos.and.returnValue(of([]));
      const licencias = [{ personalId: 16, fecha: '2026-09-01', nombreOt: 'LIC' }];
      const component = new TipoComponente(api, new DatePipe('en-US'));
      component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
      component.fechaInicial = component.fechaFinal = new Date(2026, 8, 1);
      const mensaje = spyOn(component, 'showMessage');
      spyOn(console, 'error');

      for (const status of [404, 503]) {
        api.obtenerHorariosPorOrdenYRango.and.callFake((ordenId: number) =>
          ordenId === 53 ? throwError(() => ({ status })) : of(licencias)
        );
        await component.traerMarcaciones();
        expect(component.datosReporte.map(empleado => empleado.personalId)).toEqual([18, 16]);
        const empleado = component.datosAgrupados.find(grupo => grupo.orden === 'VACACIONES')!.empleados[0];
        expect(component.obtenerTextoCelda(empleado, '2026-09-01', 0)).toBe('LIC');
      }
      expect(mensaje).toHaveBeenCalledOnceWith(
        'Se cargaron las marcaciones, pero no se pudieron consultar los horarios de la OT 53'
      );
    });
  }
});

describe('Tareo con turnos de Oficina y Cursos', () => {
  it('suma turnos completos de distintas órdenes y muestra ambas labores en el Excel', async () => {
    const component = new MantoMarcacionesComponent({} as any, new DatePipe('en-US'));
    component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
    component.fechaInicial = component.fechaFinal = new Date(2026, 9, 27);
    const curso = { id: 17, nombre: 'CAPA QUELLAVECO', descripcion: 'CURSOS QUELLAVECO' };
    const servicio = { id: 20, codigoOrdenInterna: 'OSCONVEYOR' };
    const marca = (id: number, hora: string, tipoEvento: number, ordenTrabajo: typeof curso | null) => ({
      id, tipoEvento, ordenTrabajo, ordenServicio: ordenTrabajo ? servicio : null,
      personalId: 15, fechaJornal: '2026-10-27', fecha: `2026-10-27T${hora}:00`, minutosDescanso: 60
    });
    component.marcaciones = [
      marca(4, '18:11', 1, curso),
      marca(3, '17:17', 0, curso),
      marca(2, '10:42', 1, null),
      marca(1, '10:09', 0, null)
    ];
    component.procesarDatosParaReporte();
    const descargar = spyOn(URL, 'createObjectURL').and.callThrough();
    spyOn(HTMLAnchorElement.prototype, 'click');

    await component.descargarReporteTareo();

    const archivo = descargar.calls.mostRecent().args[0] as Blob;
    const libro = new Workbook();
    await libro.xlsx.load(await archivo.arrayBuffer());
    const fila = libro.getWorksheet('Tareo')!.getRow(6);
    expect(fila.getCell('G').value).toBe('OFI, CURSO');
    expect(fila.getCell('H').value).toBe(1.45);
    expect(fila.getCell('I').value).toBe('OFICINA, CAPA QUELLAVECO');
    expect(fila.getCell('J').value).toBe(1.45);
  });

  it('omite una orden incompleta de la suma y conserva el error si ninguna tiene un par', () => {
    const component = new MantoMarcacionesComponent({} as any, new DatePipe('en-US'));
    const entrada = { fecha: '2026-10-27T10:09:00', ordenTrabajo: null };
    const salida = { fecha: '2026-10-27T10:42:00', ordenTrabajo: null };
    const salidaCurso = { fecha: '2026-10-27T18:11:00', ordenTrabajo: { id: 17 } };
    expect(component.calcularMinutosTareo({ eventosPorTipo: { 0: [entrada], 1: [salida, salidaCurso] } })).toBe(33);
    expect(component.calcularMinutosTareo({ eventosPorTipo: { 0: [entrada], 1: [salidaCurso] } })).toBeNull();
  });
});

describe('Traslado en el Reporte Tareo', () => {
  it('exporta 24 HH cuando la salida informa 14 horas de traslado y el turno dura 10 horas sin descanso', async () => {
    const component = new MantoMarcacionesComponent({} as any, new DatePipe('en-US'));
    component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
    component.fechaInicial = component.fechaFinal = new Date(2026, 10, 28);
    const marca = { personalId: 21, fechaJornal: '2026-11-28', minutosDescanso: 0, ordenTrabajo: { id: 1 } };
    component.marcaciones = [
      { ...marca, id: 1, fecha: '2026-11-28T09:00:00', tipoEvento: 0, minutosTraslado: 0 },
      { ...marca, id: 2, fecha: '2026-11-28T19:00:00', tipoEvento: 1, minutosTraslado: 14 }
    ];
    component.procesarDatosParaReporte();
    const descarga = spyOn(URL, 'createObjectURL').and.callThrough();
    spyOn(HTMLAnchorElement.prototype, 'click');

    await component.descargarReporteTareo();

    const libro = new Workbook();
    const archivo = descarga.calls.mostRecent().args[0] as Blob;
    await libro.xlsx.load(await archivo.arrayBuffer());
    const fila = libro.getWorksheet('Tareo')!.getRow(6);
    expect(fila.getCell('H').value).toBe(24);
    expect(fila.getCell('J').value).toBe(24);
  });

  it('acredita una vez el traslado informado en varios tramos y descuenta el descanso del tramo largo', () => {
    const component = new MantoMarcacionesComponent({} as any, new DatePipe('en-US'));
    const marca = { minutosTraslado: 14, minutosDescanso: 60 };
    expect(component.calcularMinutosTareo({ eventosPorTipo: {
      0: [
        { ...marca, fecha: '2026-11-28T07:00:00' },
        { ...marca, fecha: '2026-11-28T17:30:00' }
      ],
      1: [
        { ...marca, fecha: '2026-11-28T17:00:00' },
        { ...marca, fecha: '2026-11-28T18:30:00' }
      ]
    } })).toBe(24 * 60);
    expect(component.calcularMinutosTareo({
      datosSalida: { ...marca, fecha: '2026-11-28T17:00:00' }
    })).toBeNull();
  });
});

describe('Tareo de turnos nocturnos', () => {
  it('exporta los tres jornales nocturnos con horas y conserva el -1 para una entrada sin salida', async () => {
    const component = new MantoMarcacionesComponent({} as any, new DatePipe('en-US'));
    component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
    component.fechaInicial = new Date(2026, 10, 27);
    component.fechaFinal = new Date(2026, 10, 30);
    const turnos = [
      ['2026-11-27', '17:20', '08:20'],
      ['2026-11-28', '17:20', '08:20'],
      ['2026-11-29', '20:00', '06:30']
    ];
    const marca = { personalId: 21, minutosDescanso: 60, ordenTrabajo: { id: 1 } };
    component.marcaciones = turnos.flatMap(([dia, entrada, salida], i) => [
      { ...marca, id: i * 2 + 1, fechaJornal: dia, fecha: `${dia}T${entrada}:00`, tipoEvento: 0 },
      { ...marca, id: i * 2 + 2, fechaJornal: dia, fecha: `${dia}T${salida}:00`, tipoEvento: 1 }
    ]);
    component.marcaciones.push({
      ...marca, id: 7, fechaJornal: '2026-11-30', fecha: '2026-11-30T20:00:00', tipoEvento: 0
    });
    component.procesarDatosParaReporte();
    const descargar = spyOn(URL, 'createObjectURL').and.callThrough();
    spyOn(HTMLAnchorElement.prototype, 'click');

    await component.descargarReporteTareo();

    const libro = new Workbook();
    const archivo = descargar.calls.mostRecent().args[0] as Blob;
    await libro.xlsx.load(await archivo.arrayBuffer());
    const fila = libro.getWorksheet('Tareo')!.getRow(6);
    expect(['H', 'K', 'N', 'Q', 'S'].map(columna => fila.getCell(columna).value))
      .toEqual([14, 14, 9.5, -1, 37.5]);
  });
});

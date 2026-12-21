import { CommonModule, DatePipe } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { RegistroAsistenciaRangeDate } from '../../models/registro-asistencia.model';
import { ApiService } from '../../services/api.service';
import { ReporteMarcacionComponent } from '../reporte-marcacion/reporte-marcacion.component';
import { MantoMarcacionesComponent } from './manto-marcaciones.component';
import { crearVistaImpresionConformidad, leerImagenConformidad } from './reporte-conformidad';

describe('MantoMarcacionesComponent integration', () => {
  it('se crea mediante Angular DI con su propio proveedor de DatePipe', async () => {
    await TestBed.configureTestingModule({
      declarations: [MantoMarcacionesComponent],
      providers: [{ provide: ApiService, useValue: {} }]
    })
      .overrideComponent(MantoMarcacionesComponent, { set: { template: '' } })
      .compileComponents();

    const fixture = TestBed.createComponent(MantoMarcacionesComponent);

    expect(fixture.componentInstance).toBeTruthy();
  });

  for (const Componente of [ReporteMarcacionComponent, MantoMarcacionesComponent]) {
    it(`${Componente.name} limita la muestra y busca fuera de ella por DNI o nombre`, () => {
      const component = new Componente({} as ApiService, new DatePipe('en-US'));
      component.datosReporte = Array.from({ length: 12 }, (_, i) => ({
        orden: 'OFICINA', dni: String(12345670 + i), personal: `Ángela ${i}`, personalId: i, marcaciones: {}
      }));
      const idsVisibles = () => component.datosAgrupados.flatMap(grupo => grupo.empleados.map(empleado => empleado.personalId));

      component.agruparDatosPorOrden();
      expect(idsVisibles()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

      component.aplicarFiltroPersonal('12345681');
      expect(idsVisibles()).toEqual([11]);

      component.aplicarFiltroPersonal('angela');
      expect(component.totalFilasCoincidentes).toBe(12);
      component.cambiarPaginaPersonal(1);
      expect(idsVisibles()).toEqual([10, 11]);

      component.aplicarFiltroPersonal('sin coincidencias');
      expect(idsVisibles()).toEqual([]);
      component.aplicarFiltroPersonal('');
      expect(idsVisibles().length).toBe(10);
      expect(component.datosReporte.length).toBe(12);
    });
  }

  it('renderiza grupos de marcaciones y asignaciones con el trackBy compartido', async () => {
    await TestBed.configureTestingModule({
      imports: [CommonModule],
      declarations: [MantoMarcacionesComponent],
      providers: [{ provide: ApiService, useValue: { listarOrdenTrabajoCabeceraSimplificado: () => of([]) } }]
    })
      .overrideComponent(MantoMarcacionesComponent, { set: {
        template: '<div *ngFor="let grupo of datosAgrupados; trackBy: trackByGrupo">{{ grupo.orden }}</div>'
      } })
      .compileComponents();

    const fixture = TestBed.createComponent(MantoMarcacionesComponent);
    const component = fixture.componentInstance;
    const empleado = { orden: 'OT 53', dni: '12345678', personal: 'Ana', personalId: 15, marcaciones: {} };
    component.datosReporte = [empleado, { ...empleado, ordenAsignacionId: 53 }];
    component.agruparDatosPorOrden();

    expect(() => fixture.detectChanges()).not.toThrow();
    expect(fixture.nativeElement.querySelectorAll('div').length).toBe(2);
  });
});

describe('Reporte de conformidad de marcaciones', () => {
  const empleado = { personalId: 194, dni: '00123456', personal: 'Trabajador de prueba', orden: 'OT 1', marcaciones: {} };
  const marca = (id: number, fecha: string, tipoEvento: number, adjuntos: { tipo: number; adjuntoId: number }[] = []) => ({
    id, fecha, fechaJornal: '2026-11-26', personalId: empleado.personalId,
    tipoEvento, ordenTrabajo: { id: 1 }, adjuntos
  });

  for (const Componente of [ReporteMarcacionComponent, MantoMarcacionesComponent]) {
    it(`${Componente.name} descarga un PDF A4 vertical y recupera un solo adjunto de firma por jornal`, async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 30;
      canvas.height = 10;
      const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
      const urlFirma = 'https://example.test/firma.png';
      const fetchImagen = spyOn(window, 'fetch').and.callFake(async entrada =>
        entrada === urlFirma ? new Response(png) : new Response(null, { status: 404 })
      );
      const api = jasmine.createSpyObj('ApiService', ['obtenerAdjuntoImagen', 'descargarAdjunto']);
      api.obtenerAdjuntoImagen.and.returnValue(of(` ${urlFirma}\n`));
      const component = new Componente(api, new DatePipe('en-US'));
      component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
      component.columnasdinamicas = [{ fecha: '2026-11-26' }, { fecha: '2026-11-27' }];
      component.marcaciones = [
        marca(3, '2026-11-26T19:00:00', 1),
        marca(2, '2026-11-26T18:00:00', 1, [{ tipo: 3, adjuntoId: 24953 }]),
        marca(1, '2026-11-26T08:00:00', 0, [{ tipo: 1, adjuntoId: 99 }, { tipo: 3, adjuntoId: 24953 }])
      ];
      const descargar = spyOn(URL, 'createObjectURL').and.callThrough();
      const mostrarMensaje = spyOn(component, 'showMessage');
      spyOn(HTMLAnchorElement.prototype, 'click');

      await component.descargarReporteConformidad(empleado);

      expect(api.obtenerAdjuntoImagen).toHaveBeenCalledOnceWith(24953);
      expect(api.descargarAdjunto).not.toHaveBeenCalled();
      expect(fetchImagen).toHaveBeenCalledWith(urlFirma, { cache: 'no-store' });
      expect(mostrarMensaje).toHaveBeenCalledOnceWith('Reporte de conformidad descargado', 'success');
      const archivo = descargar.calls.mostRecent().args[0] as Blob;
      expect(archivo.type).toBe('application/pdf');
      const pdf = await archivo.text();
      expect(pdf).toMatch(/^%PDF-/);
      const medidas = pdf.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
      expect(Number(medidas?.[1])).toBeCloseTo(595.28);
      expect(Number(medidas?.[2])).toBeCloseTo(841.89);
      expect(pdf).toContain('/Subtype /Image');
    });
  }

  it('resuelve una respuesta de adjunto que entrega el enlace como texto JSON', async () => {
    const canvas = document.createElement('canvas');
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
    const fetchImagen = spyOn(window, 'fetch').and.callFake(async () => new Response(png));
    const url = 'https://example.test/firma.png';
    const imagen = await leerImagenConformidad(new Blob([JSON.stringify(url)], { type: 'application/json' }));
    expect(fetchImagen).toHaveBeenCalledOnceWith(url, { cache: 'no-store' });
    expect(imagen.base64).toMatch(/^data:image\/png;base64,/);
  });

  it('prepara la impresión A4 con una firma directa cuando solo se puede mostrar como imagen', () => {
    const adjunto = { id: 1, tipo: 3, adjuntoId: 24953 };
    const urlFirma = 'https://example.test/firma.png';
    const documento = document.implementation.createHTMLDocument();
    const imagenes = crearVistaImpresionConformidad(documento, {
      ...empleado, fechas: ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'], marcaciones: [
        marca(1, '2026-11-26T08:12:43', 0),
        { ...marca(2, '2026-11-26T18:56:50', 1), registroAsistenciaAdjuntos: [adjunto] },
        { ...marca(3, '2026-11-26T19:00:00', 1), registroAsistenciaAdjuntos: [adjunto] },
        { ...marca(4, '2026-11-27T07:00:00', 0), fechaJornal: '2026-11-27' }
      ] as RegistroAsistenciaRangeDate[]
    }, new Map([[24953, urlFirma]]));

    expect(documento.head.textContent).toContain('A4 portrait; margin: 5mm');
    expect(documento.head.textContent).toContain('header, p, th { font-size: 7pt; font-weight: bold;');
    expect(documento.head.textContent).toContain('h1 { margin: 0; font-size: 10pt;');
    expect(documento.body.textContent).toContain('09:44:07');
    expect(documento.body.textContent).not.toContain('19:00:00');
    expect(documento.body.textContent).not.toContain('07:00:00');
    const filas = documento.querySelectorAll<HTMLTableRowElement>('tbody tr');
    expect(filas.length).toBe(4);
    expect(filas[1].cells[0].textContent).toBe('26/11/2026');
    for (const i of [0, 2, 3]) {
      expect(Array.from(filas[i].cells, celda => celda.textContent))
        .toEqual([`${25 + i}/11/2026`, '', '', '', '', '', '', '']);
    }
    expect(documento.querySelector('footer')?.textContent).toContain('Días trabajados: 1');
    expect(documento.body.textContent).not.toContain('Firma no disponible');
    expect(imagenes.length).toBe(1);
    expect(imagenes[0].getAttribute('src')).toBe(urlFirma);
    expect(imagenes[0].hasAttribute('crossorigin')).toBeFalse();
    expect((imagenes[0].parentElement as HTMLTableCellElement).rowSpan).toBe(1);
  });

  it('agrupa entrada y salida nocturnas en una fila y muestra la fecha efectiva de salida', () => {
    const documento = document.implementation.createHTMLDocument();
    const marcaciones = [
      marca(2, '2026-11-26T06:30:00', 1),
      marca(1, '2026-11-26T20:00:54', 0),
      { ...marca(3, '2026-11-26T05:30:00', 1), ordenTrabajo: { id: 2 } }
    ] as RegistroAsistenciaRangeDate[];
    crearVistaImpresionConformidad(documento, {
      ...empleado, fechas: ['2026-11-26'], marcaciones
    }, new Map());

    const filas = documento.querySelectorAll('tbody tr');
    expect(filas.length).toBe(1);
    expect(Array.from(filas[0].querySelectorAll('td')).slice(1, 4).map(celda => celda.textContent))
      .toEqual(['20:00:54', '27/11/2026\n06:30:00', '09:29:06']);
    expect(marcaciones[0].fecha).toBe('2026-11-26T06:30:00');
  });

  it('carga la foto de tipo 1 y omite la firma de tipo 3 en el detalle', async () => {
    const api = jasmine.createSpyObj('ApiService', ['obtenerAdjuntoImagen']);
    api.obtenerAdjuntoImagen.and.returnValue(of('https://example.test/foto.png'));
    const component = new MantoMarcacionesComponent(api, new DatePipe('en-US'));
    component.abrirDetalleDatosMarcacion(empleado, marca(1, '2026-11-26T08:00:00', 0, [
      { tipo: 3, adjuntoId: 24953 }, { tipo: 1, adjuntoId: 10 }
    ]));
    await Promise.resolve();
    expect(component.rostroUrl).toBe('https://example.test/foto.png');

    component.abrirDetalleDatosMarcacion(empleado, {
      ...marca(2, '2026-11-26T18:00:00', 1, [{ tipo: 3, adjuntoId: 24953 }]), adjuntoId: 24953
    });
    await Promise.resolve();
    expect(api.obtenerAdjuntoImagen).toHaveBeenCalledOnceWith(10);
    expect(component.rostroUrl).toBeNull();
  });
});

import { CommonModule, DatePipe } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { Workbook } from 'exceljs';

import { ApiService } from '../../services/api.service';
import { MantoMarcacionesComponent } from './manto-marcaciones.component';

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

  it('descarga un Excel con la primera salida, refrigerio y una imagen de firma por jornal', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 30;
    canvas.height = 10;
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
    spyOn(window, 'fetch').and.callFake(async () => new Response(png));
    const api = jasmine.createSpyObj('ApiService', ['obtenerAdjuntoImagen']);
    api.obtenerAdjuntoImagen.and.returnValue(of('https://example.test/firma.png'));
    const component = new MantoMarcacionesComponent(api, new DatePipe('en-US'));
    component.blockUI = jasmine.createSpyObj('BlockUI', ['start', 'stop']);
    component.columnasdinamicas = [{ fecha: '2026-11-26' }, { fecha: '2026-11-27' }];
    component.marcaciones = [
      marca(3, '2026-11-26T19:00:00', 1),
      marca(2, '2026-11-26T18:00:00', 1, [{ tipo: 3, adjuntoId: 24953 }]),
      marca(1, '2026-11-26T08:00:00', 0, [{ tipo: 1, adjuntoId: 99 }, { tipo: 3, adjuntoId: 24953 }])
    ];
    const descargar = spyOn(URL, 'createObjectURL').and.callThrough();
    spyOn(HTMLAnchorElement.prototype, 'click');

    await component.descargarReporteConformidad(empleado);

    expect(api.obtenerAdjuntoImagen).toHaveBeenCalledOnceWith(24953);
    const libro = new Workbook();
    await libro.xlsx.load(await (descargar.calls.mostRecent().args[0] as Blob).arrayBuffer());
    const hoja = libro.getWorksheet('Conformidad')!;
    expect(hoja.getRow(7).values).toEqual([
      , 'FECHA', 'HORA DE INGRESO', 'HORA DE SALIDA', 'TOTAL DE HORAS',
      'UBICACIÓN', 'N° DE ORDEN DE SERVICIO', 'OBSERVACIONES', 'FIRMA'
    ]);
    expect(hoja.getCell('C9').value).toEqual(new Date(Date.UTC(2026, 10, 26, 18)));
    expect(hoja.getCell('D9').value).toEqual(new Date(Date.UTC(1899, 11, 30, 9)));
    expect(hoja.getCell('D9').numFmt).toBe('[h]:mm:ss');
    expect(hoja.getCell('D10').value).toBeNull();
    expect(hoja.getCell('H10').master.address).toBe('H9');
    expect(hoja.getImages().length).toBe(2);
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

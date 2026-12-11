import { CommonModule } from '@angular/common';
import '@angular/common/locales/global/es-PE';
import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { DxButtonModule } from 'devextreme-angular';
import { of } from 'rxjs';

import { AnalogClockComponent } from '../analog-clock/analog-clock.component';
import { ApiService } from '../services/api.service';
import { AuthService } from '../services/auth.service';
import { MarcacionComponent } from './marcacion.component';

describe('MarcacionComponent con es-PE', () => {
  const api = jasmine.createSpyObj<ApiService>('ApiService', ['subirAdjunto', 'registrarAsistencia']);

  beforeEach(async () => {
    api.subirAdjunto.calls.reset();
    api.registrarAsistencia.calls.reset();
    await TestBed.configureTestingModule({
      imports: [CommonModule, DxButtonModule],
      declarations: [MarcacionComponent, AnalogClockComponent],
      providers: [
        { provide: LOCALE_ID, useValue: 'es-PE' },
        { provide: AuthService, useValue: { getClaims: () => ({}) } },
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: {} }
      ]
    }).compileComponents();
  });

  for (const { hora, visible, hora24 } of [
    { hora: 0, visible: '12:05:09 AM', hora24: '00:05:09' },
    { hora: 12, visible: '12:05:09 PM', hora24: '12:05:09' },
    { hora: 18, visible: '06:05:09 PM', hora24: '18:05:09' }
  ]) {
    it(`muestra ${visible} para la hora local ${hora24}`, () => {
      jasmine.clock().withMock(() => {
        jasmine.clock().mockDate(new Date(2026, 11, 11, hora, 5, 9));
        const fixture = TestBed.createComponent(MarcacionComponent);
        const component = fixture.componentInstance;
        spyOn(component, 'initCamera').and.resolveTo();
        spyOn(component, 'forceRequestLocationPermission').and.resolveTo();

        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.digital-clock h1').textContent.trim()).toBe(visible);
        expect(component.relojComponent.getHora()).toBe(hora24);
        fixture.destroy();
      });
    });
  }

  it('registra la foto y ubicación sin enviar una hora convertida por el navegador', async () => {
    const fixture = TestBed.createComponent(MarcacionComponent);
    const component = fixture.componentInstance;
    component.hasLocationPermission = true;
    component.latitude = -12.05;
    component.longitude = -77.04;
    spyOn(component, 'forceRequestLocationPermission').and.resolveTo();
    spyOn(component, 'capturePhoto').and.returnValue('data:image/jpeg;base64,AA==');
    spyOn<any>(component, 'delay').and.resolveTo();
    spyOn<any>(component, 'realizarLogout');
    api.subirAdjunto.and.returnValue(of({ id: 123 }));
    api.registrarAsistencia.and.returnValue(of({ id: 456 }));

    await component.marcar();

    expect(api.subirAdjunto).toHaveBeenCalledOnceWith(1, jasmine.any(File));
    expect(api.registrarAsistencia).toHaveBeenCalledOnceWith({
      latitud: -12.05,
      longitud: -77.04,
      adjuntoId: 123
    });
    expect(component.statusSteps.registeringAttendance).toBe('success');
  });
});

import '@angular/compiler';
import { enableProdMode, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './src/app.component';

enableProdMode();

bootstrapApplication(AppComponent, {
  providers: [provideZonelessChangeDetection()],
}).catch(() => console.error('Application failed to start.'));

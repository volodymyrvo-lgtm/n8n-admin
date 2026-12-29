import { describe, expect, it } from 'vitest';
import { isPushJob, resolveBannerName } from './banner-name.js';

const job = (taskDescription: string | null, messageType: string | null = null) => ({ taskDescription, messageType });
const EM = 'churn 30 em id 18 az v2 r10 id 194';
const PUSH = 'churn 30 push id 10 az v1 r10 id 315 b2';

describe('resolveBannerName', () => {
  it('замінює початкове число на em id й додає _c/_v/_r', () => {
    expect(resolveBannerName('194_az', job(EM))).toEqual({ name: '18_az_c30_v2_r10' });
    expect(resolveBannerName('7_ru', job('churn 15 em id 7 ru v1 r3 id 12'))).toEqual({ name: '7_ru_c15_v1_r3' });
  });

  it('push-джоба: число з push id, суфікс закінчується на _p, b2 ігнорується', () => {
    expect(resolveBannerName('315_az', job(PUSH))).toEqual({ name: '10_az_c30_v1_r10_p' });
    expect(resolveBannerName('315_az', job('churn 30 push id 10 az v1 r10 id 315'))).toEqual({ name: '10_az_c30_v1_r10_p' });
  });

  it('b2 в кінці не впливає на звичайну джобу', () => {
    expect(resolveBannerName('194_az', job(`${EM} b2`))).toEqual({ name: '18_az_c30_v2_r10' });
  });

  it('push визначається і за messageType; тоді число з em id', () => {
    expect(resolveBannerName('9_az', job('churn 15 em id 7 az v1 r2 id 9', 'web_push'))).toEqual({ name: '7_az_c15_v1_r2_p' });
  });

  it('зберігає розширення', () => {
    expect(resolveBannerName('194_az.png', job(EM))).toEqual({ name: '18_az_c30_v2_r10.png' });
    expect(resolveBannerName('315_az.PNG', job(PUSH))).toEqual({ name: '10_az_c30_v1_r10_p.PNG' });
  });

  it('ідемпотентна: вже сформована назва не змінюється, застарілий суфікс замінюється', () => {
    expect(resolveBannerName('18_az_c30_v2_r10', job(EM))).toEqual({ name: '18_az_c30_v2_r10' });
    expect(resolveBannerName('10_az_c30_v1_r10_p', job(PUSH))).toEqual({ name: '10_az_c30_v1_r10_p' });
    expect(resolveBannerName('194_az_c15_v1_r1', job(EM))).toEqual({ name: '18_az_c30_v2_r10' });
    expect(resolveBannerName('315_az_p', job(PUSH))).toEqual({ name: '10_az_c30_v1_r10_p' });
  });

  it('на неповний чи неоднозначний опис лишає назву як є й каже чому', () => {
    expect(resolveBannerName('194_az', job(null))).toEqual({ name: '194_az', problem: 'порожній task_description' });
    expect(resolveBannerName('194_az', job('churn 30 az'))).toMatchObject({ name: '194_az', problem: expect.stringContaining('не знайдено') });
    expect(resolveBannerName('194_az', job('churn 30 em id 18 em id 19 v2 r10'))).toMatchObject({ name: '194_az', problem: expect.stringContaining('неоднозначно') });
    expect(resolveBannerName('194_az', job('churn 30 az v1 r10 push'))).toMatchObject({ name: '194_az', problem: expect.stringContaining('push id') });
  });

  it('назва без початкового числа лишається як є', () => {
    expect(resolveBannerName('az_194', job(EM))).toEqual({ name: 'az_194', problem: 'назва не починається з числа' });
  });

  it('надто довга нова назва не застосовується', () => {
    const long = `1${'a'.repeat(250)}`;
    expect(resolveBannerName(long, job(EM))).toMatchObject({ name: long, problem: expect.stringContaining('255') });
  });
});

describe('isPushJob', () => {
  it('знаходить push в описі й типі повідомлення, але не pushover', () => {
    expect(isPushJob('x push y', null)).toBe(true);
    expect(isPushJob('x', 'mobile_push')).toBe(true);
    expect(isPushJob('x web-push', null)).toBe(true);
    expect(isPushJob('pushover', 'email')).toBe(false);
    expect(isPushJob(null, null)).toBe(false);
  });
});

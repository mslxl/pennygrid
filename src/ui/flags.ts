// The flag of each currency's country or region (the EU's for the euro),
// square, from flag-icons (MIT, see assets/flags/LICENSE).

import type { ImageAsset } from "nsh";
import cnFlag from "../../assets/flags/cn.svg";
import usFlag from "../../assets/flags/us.svg";
import euFlag from "../../assets/flags/eu.svg";
import jpFlag from "../../assets/flags/jp.svg";
import gbFlag from "../../assets/flags/gb.svg";
import hkFlag from "../../assets/flags/hk.svg";
import twFlag from "../../assets/flags/tw.svg";
import moFlag from "../../assets/flags/mo.svg";
import krFlag from "../../assets/flags/kr.svg";
import sgFlag from "../../assets/flags/sg.svg";
import auFlag from "../../assets/flags/au.svg";
import caFlag from "../../assets/flags/ca.svg";
import nzFlag from "../../assets/flags/nz.svg";
import chFlag from "../../assets/flags/ch.svg";
import seFlag from "../../assets/flags/se.svg";
import norwayFlag from "../../assets/flags/no.svg";
import dkFlag from "../../assets/flags/dk.svg";
import icelandFlag from "../../assets/flags/is.svg";
import plFlag from "../../assets/flags/pl.svg";
import czFlag from "../../assets/flags/cz.svg";
import huFlag from "../../assets/flags/hu.svg";
import ruFlag from "../../assets/flags/ru.svg";
import uaFlag from "../../assets/flags/ua.svg";
import trFlag from "../../assets/flags/tr.svg";
import ilFlag from "../../assets/flags/il.svg";
import aeFlag from "../../assets/flags/ae.svg";
import saFlag from "../../assets/flags/sa.svg";
import qaFlag from "../../assets/flags/qa.svg";
import kwFlag from "../../assets/flags/kw.svg";
import egFlag from "../../assets/flags/eg.svg";
import zaFlag from "../../assets/flags/za.svg";
import ngFlag from "../../assets/flags/ng.svg";
import indiaFlag from "../../assets/flags/in.svg";
import pkFlag from "../../assets/flags/pk.svg";
import bdFlag from "../../assets/flags/bd.svg";
import npFlag from "../../assets/flags/np.svg";
import lkFlag from "../../assets/flags/lk.svg";
import thFlag from "../../assets/flags/th.svg";
import myFlag from "../../assets/flags/my.svg";
import idFlag from "../../assets/flags/id.svg";
import phFlag from "../../assets/flags/ph.svg";
import vnFlag from "../../assets/flags/vn.svg";
import khFlag from "../../assets/flags/kh.svg";
import laFlag from "../../assets/flags/la.svg";
import mmFlag from "../../assets/flags/mm.svg";
import mnFlag from "../../assets/flags/mn.svg";
import kzFlag from "../../assets/flags/kz.svg";
import brFlag from "../../assets/flags/br.svg";
import mxFlag from "../../assets/flags/mx.svg";
import arFlag from "../../assets/flags/ar.svg";
import clFlag from "../../assets/flags/cl.svg";
import coFlag from "../../assets/flags/co.svg";

/** A currency's flag by its ISO code; a currency without one has none. */
export const CURRENCY_FLAGS: Record<string, ImageAsset> = {
  CNY: cnFlag,
  USD: usFlag,
  EUR: euFlag,
  JPY: jpFlag,
  GBP: gbFlag,
  HKD: hkFlag,
  TWD: twFlag,
  MOP: moFlag,
  KRW: krFlag,
  SGD: sgFlag,
  AUD: auFlag,
  CAD: caFlag,
  NZD: nzFlag,
  CHF: chFlag,
  SEK: seFlag,
  NOK: norwayFlag,
  DKK: dkFlag,
  ISK: icelandFlag,
  PLN: plFlag,
  CZK: czFlag,
  HUF: huFlag,
  RUB: ruFlag,
  UAH: uaFlag,
  TRY: trFlag,
  ILS: ilFlag,
  AED: aeFlag,
  SAR: saFlag,
  QAR: qaFlag,
  KWD: kwFlag,
  EGP: egFlag,
  ZAR: zaFlag,
  NGN: ngFlag,
  INR: indiaFlag,
  PKR: pkFlag,
  BDT: bdFlag,
  NPR: npFlag,
  LKR: lkFlag,
  THB: thFlag,
  MYR: myFlag,
  IDR: idFlag,
  PHP: phFlag,
  VND: vnFlag,
  KHR: khFlag,
  LAK: laFlag,
  MMK: mmFlag,
  MNT: mnFlag,
  KZT: kzFlag,
  BRL: brFlag,
  MXN: mxFlag,
  ARS: arFlag,
  CLP: clFlag,
  COP: coFlag,
};

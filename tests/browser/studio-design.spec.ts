import {expect,test,type Page} from '@playwright/test';
import type {Scene} from '../../lib/scene';

test.use({baseURL:'http://127.0.0.1:4195'});

async function clickPlan(page:Page,x:number,y:number){
  const svg=page.getByRole('img',{name:/Plan CFA interactif/});
  const pos=await svg.evaluate((el,[x,y])=>{
    const p=new DOMPoint(x,y).matrixTransform((el as SVGSVGElement).getScreenCTM()!);
    return {x:p.x,y:p.y};
  },[x,y]);
  await page.mouse.click(pos.x,pos.y);
}
async function draft(page:Page):Promise<Scene>{
  return page.evaluate(()=>JSON.parse(localStorage.getItem('novelexia-cfa-studio-v03-demo-admin')||'{}').scene);
}

test('lighting controls leave space before manual placement and a new room can be named Balcon',async({page})=>{
  await page.goto('/studio?new=1');
  await page.getByRole('button',{name:'Éclairage et commandes',exact:true}).click();
  const select=page.getByLabel('Commande d’éclairage à générer');
  await select.selectOption('dimmer');
  const lighting=page.locator('.lighting-settings'),heading=page.getByText('PLACEMENT MANUEL',{exact:true});
  const bounds=await lighting.boundingBox();
  expect((await heading.boundingBox())!.y-bounds!.y-bounds!.height).toBeGreaterThanOrEqual(16);
  await page.getByRole('button',{name:'Local',exact:true}).click();
  await clickPlan(page,4,3);await clickPlan(page,10,8);
  const panel=page.getByRole('complementary',{name:'Propriétés et conception IA'});
  await panel.getByRole('combobox',{name:'Usage',exact:true}).selectOption('BALCONY');
  await expect(panel.getByLabel('Nom',{exact:true})).toHaveValue('Balcon');
  await expect(page.locator('.plan-canvas svg text').filter({hasText:/^Balcon$/})).toBeVisible();
});

test('generate a cable route, edit a bend and remeasure the same reference',async({page})=>{
  await page.goto('/studio?new=1');
  await page.getByRole('combobox',{name:'Symbole',exact:true}).selectOption('RJ45');
  for(const x of [3,12]){
    await page.getByRole('button',{name:'Placer sur le plan'}).click();
    await clickPlan(page,x,5);
  }
  await page.getByRole('button',{name:'Calculer le câblage'}).click();
  await expect(page.locator('[data-kind="device"][data-id="RACK-01"]')).toBeVisible();
  await page.getByRole('button',{name:'Nomenclature',exact:true}).click();
  await page.getByRole('button',{name:'Voir RJ45-02'}).click();
  await page.getByRole('button',{name:'Modifier le tracé'}).click();
  const y=page.getByRole('spinbutton',{name:'Point 1 · Y (m)',exact:true});
  await y.fill('7');await y.press('Tab');
  await page.getByRole('button',{name:'Appliquer le tracé'}).click();
  await expect(page.getByText('Tracé personnalisé',{exact:true})).toBeVisible();
  await expect.poll(async()=>(await draft(page))?.levels[0].devices.find(d=>d.id==='RJ45-02')?.cable.override?.via[0][1]).toBe(7);
  const original=(await draft(page)).levels[0].devices.find(d=>d.id==='RJ45-02')!.cable.calc_length_m!;
  await page.getByRole('button',{name:'Calibrer',exact:true}).click();
  await clickPlan(page,3,3);await clickPlan(page,8,3);
  await page.getByRole('spinbutton',{name:'Distance réelle (m)'}).fill('10');
  await page.getByRole('button',{name:'Calibrer le niveau'}).click();
  await expect(page.getByRole('button',{name:/Cote de référence.*10 m/})).toBeVisible();
  await expect.poll(async()=>(await draft(page))?.levels[0].calibration_reference?.metres).toBe(10);
  const level=(await draft(page)).levels[0],cable=level.devices.find(d=>d.id==='RJ45-02')!.cable;
  expect(cable.override!.via[0][1]).toBeCloseTo(14,0);
  expect(cable.calc_length_m!).toBeGreaterThan(original);
  await page.getByRole('button',{name:/Cote de référence/}).click();
  await page.getByRole('spinbutton',{name:'Distance réelle (m)'}).fill('5');
  await page.getByRole('button',{name:'Calibrer le niveau'}).click();
  await expect.poll(async()=>(await draft(page))?.levels[0].calibration_reference?.metres).toBe(5);
});

test('add a priced catalogue item, configure a trusted source and retain the quoted price',async({page})=>{
  await page.goto('/studio');
  await page.getByRole('button',{name:'Devis',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Catalogue',exact:true}).click();
  await dialog.getByRole('button',{name:'Ajouter un équipement'}).click();
  await dialog.getByLabel('Désignation',{exact:true}).fill('Boîte de dérivation');
  await dialog.getByLabel('Fabricant',{exact:true}).fill('Atelier');
  await dialog.getByLabel('Référence fabricant').fill('BD-10');
  await dialog.getByLabel('Prix catalogue HT (FCFA)').fill('3500');
  await dialog.getByLabel('Date du tarif').fill('2025-02-14');
  await dialog.getByRole('button',{name:'Enregistrer au catalogue'}).click();
  await dialog.getByLabel('Rechercher dans le catalogue').fill('BD-10');
  const item=dialog.locator('.catalog-item');
  await expect(item).toContainText('Prix saisi');
  await item.getByRole('button',{name:'Ajouter au devis'}).click();
  await dialog.getByRole('button',{name:'Devis',exact:true}).click();
  const qty=dialog.getByLabel('Quantité · Boîte de dérivation');
  await qty.fill('3');await qty.press('Tab');
  await expect(qty.locator('xpath=ancestor::div[contains(@class,"quote-section")]')).toContainText(/10\s*500 FCFA/);
  await dialog.getByRole('button',{name:'Sources de confiance'}).click();
  await dialog.getByRole('button',{name:'Ajouter une source'}).click();
  await dialog.getByLabel('Nom du fournisseur').fill('Fournisseur BF');
  await dialog.getByLabel('URL du flux JSON (HTTPS)').fill('https://fournisseur.example/prix');
  await dialog.getByRole('button',{name:'Enregistrer la source'}).click();
  await expect(dialog.locator('.catalog-item')).toContainText('Fournisseur BF');
  await page.reload();
  await page.getByRole('button',{name:'Devis',exact:true}).click();
  await expect(dialog.getByLabel('Quantité · Boîte de dérivation')).toHaveValue('3');
  await dialog.getByRole('button',{name:'Catalogue',exact:true}).click();
  await dialog.getByLabel('Rechercher dans le catalogue').fill('BD-10');
  await dialog.getByRole('button',{name:'Saisir un prix atelier'}).click();
  await dialog.getByLabel('Prix catalogue HT (FCFA)').fill('4000');
  await dialog.getByRole('button',{name:'Enregistrer au catalogue'}).click();
  await dialog.getByRole('button',{name:'Devis',exact:true}).click();
  await expect(dialog.getByLabel('Quantité · Boîte de dérivation').locator('xpath=ancestor::div[contains(@class,"quote-section")]')).toContainText(/10\s*500 FCFA/);
  await dialog.getByRole('button',{name:/Reprendre le tarif catalogue/}).click();
  await expect(dialog.getByLabel('Quantité · Boîte de dérivation').locator('xpath=ancestor::div[contains(@class,"quote-section")]')).toContainText(/12\s*000 FCFA/);
});

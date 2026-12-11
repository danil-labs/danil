from pathlib import Path
import os
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4188/tests/fixtures/billing-v2-harness.html"
BROWSER = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE")
if not BROWSER and os.name == "nt":
    browsers = list(Path(os.environ["LOCALAPPDATA"]).joinpath("ms-playwright").glob("chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"))
    if browsers:
        BROWSER = str(max(browsers, key=lambda path: int(path.parts[-3].rsplit("-", 1)[1])))

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, **({"executable_path": BROWSER} if BROWSER else {}))
    page = browser.new_page()
    page.set_default_navigation_timeout(120000)
    page.goto(BASE + "?role=owner&variants=1", wait_until="networkidle")
    for name in ["Team", "Enterprise"]:
        page.locator("article").get_by_text(name, exact=True).wait_for()
    assert page.get_by_role("heading", name="Tu plan: Pro").count() == 1
    assert page.locator("article").get_by_text("Free", exact=True).count() == 0
    # Business es la variante que anuncia el catálogo (Team + edición business): su propia tarjeta.
    assert page.locator("article").get_by_text("Business", exact=True).count() == 1
    enterprise = page.locator("article").filter(has_text="Enterprise")
    assert enterprise.get_by_role("link", name="Hablemos").count() == 1
    assert enterprise.get_by_role("button").count() == 0
    page.locator("article").filter(has_text="Team").get_by_role("button", name="Cambiar de plan").click()
    assert "checkout:team:" not in page.evaluate("window.billingCalls")
    page.get_by_role("button", name="Continuar al pago").click()
    page.wait_for_function("window.billingCalls.includes('checkout:team:')")
    page.goto(BASE + "?role=member", wait_until="networkidle")
    page.get_by_text("Comprados", exact=True).wait_for()
    assert page.get_by_role("button", name="Cambiar de plan").count() == 0
    assert page.get_by_role("button", name="Cancelar suscripción").count() == 0
    page.goto(BASE + "?role=owner&payer=yes", wait_until="networkidle")
    page.get_by_role("button", name="Cambiar de plan").wait_for()
    assert page.get_by_role("button", name="Cancelar suscripción").count() == 0
    assert page.get_by_role("button", name="Administrar suscripción").count() == 1
    assert page.get_by_text("Facturas", exact=True).count() == 0
    assert page.get_by_role("button", name="Reanudar suscripción").count() == 0
    # La línea de estado del plan: el fixture está suspendido por impago.
    page.get_by_text("Tu plan está en pausa porque no pudimos cobrar el último pago.", exact=False).wait_for()
    assert page.get_by_role("button", name="Pagar factura pendiente").count() == 1
    page.goto(BASE + "?role=owner&payer=yes&status=payment-method", wait_until="networkidle")
    page.get_by_text("Plan Team activo hasta 11 ene 2027", exact=False).wait_for()
    assert page.get_by_role("button", name="Agregar método de pago").count() == 1
    page.goto(BASE + "?role=owner&status=payment-method", wait_until="networkidle")
    page.get_by_text("Pide a quien paga que agregue un método de pago", exact=False).wait_for()
    assert page.get_by_role("button", name="Agregar método de pago").count() == 0
    page.goto(BASE + "?role=owner&status=renews", wait_until="networkidle")
    page.get_by_text("Se renueva el 14 ene 2027", exact=True).wait_for()
    page.goto(BASE + "?role=owner&status=ends", wait_until="networkidle")
    page.get_by_text("Tu plan termina el 14 ene 2027", exact=True).wait_for()
    for operation, label in [
        ("plan", "Cambiar de plan"),
        ("credits", "Comprar créditos"),
    ]:
        payment = browser.new_page()
        payment.route("https://checkout.stripe.com/**", lambda route: route.fulfill(body="Pago simulado"))
        payment.goto(BASE + f"?pending={operation}")
        payment.get_by_role("button", name=label).click()
        if operation == "plan":
            payment.get_by_role("button", name="Continuar al pago").click()
        payment.get_by_text("Preparando el pago", exact=True).wait_for()
        payment.wait_for_url("https://checkout.stripe.com/c/pay/synthetic")
        payment.close()
    page.goto(BASE + "?role=owner", wait_until="networkidle")
    page.get_by_role("button", name="Mostrar más").first.click(timeout=5000)
    page.get_by_text("22 nov 2026", exact=True).wait_for()
    assert "transactions:next_page" in page.evaluate("window.billingCalls")
    page.goto(BASE + "?new=1&role=member", wait_until="networkidle")
    page.get_by_role("button", name="Crear organización").click()
    page.get_by_label("Nombre de la organización").fill("Café Danil")
    page.get_by_label("Plan").select_option("team")
    page.get_by_role("button", name="Continuar al pago").click()
    page.get_by_text("Preparando el pago", exact=True).wait_for()
    assert "new:team:Café Danil" in page.evaluate("window.billingCalls")
    page.goto(BASE + "?return=success&checkout=bchk_01SYNTHETICCHK0001&result=success", wait_until="networkidle")
    page.get_by_text("Pago confirmado y plan activo", exact=True).wait_for(timeout=12000)
    page.get_by_text("Creando máquina", exact=True).wait_for()
    assert "select:org_NEW" in page.evaluate("window.billingCalls")
    assert "checkout=" not in page.url and "result=" not in page.url
    page.goto(BASE + "?return=cancel&checkout=bchk_01SYNTHETICCHK0001&result=cancel", wait_until="domcontentloaded")
    page.get_by_text("No se completó el pago, puedes intentarlo de nuevo", exact=True).wait_for()
    page.get_by_text("Pago confirmado y plan activo", exact=True).wait_for(timeout=12000)
    assert "select:org_NEW" in page.evaluate("window.billingCalls")
    for terminal, copy in [("expired", "El pago expiró"), ("canceled", "Pago cancelado")]:
        page.goto(BASE + f"?return={terminal}&checkout=bchk_01SYNTHETICCHK0001&result=success")
        page.get_by_text(copy, exact=True).wait_for()
        assert page.get_by_text("Creando máquina", exact=True).count() == 0
        assert "select:org_NEW" not in page.evaluate("window.billingCalls")
    page.goto(BASE + "?return=foreign&checkout=bchk_01SYNTHETICCHK0001&result=success", wait_until="networkidle")
    page.get_by_text("No disponible", exact=True).wait_for()
    assert page.evaluate("window.billingCalls").count("checkout-status") == 1
    page.goto(BASE + "?return=cancel-paid-pending&short=1&checkout=bchk_01SYNTHETICCHK0001&result=cancel", wait_until="networkidle")
    page.wait_for_function("window.billingDeadlineElapsed === true")
    page.get_by_text("Pago confirmado, activando el plan", exact=True).wait_for(timeout=5000)
    page.goto(BASE + "?new=1&catalog=retry", wait_until="networkidle")
    page.get_by_role("button", name="Crear organización").click()
    page.get_by_label("Nombre de la organización").wait_for(timeout=5000)
    assert page.evaluate("window.billingCalls").count("catalog") == 2
    checkout = "&return=success&checkout=bchk_01SYNTHETICCHK0001&result=success"
    page.goto(BASE + "?gate=1" + checkout)
    page.get_by_text("Pago confirmado y plan activo", exact=True).wait_for(timeout=12000)
    assert "select:org_NEW" in page.evaluate("window.billingCalls")
    for new_organization in [False, True]:
        page.goto(BASE + "?promo-error=1" + ("&new=1" if new_organization else "&plan=team&promo=INVALIDO"))
        if new_organization:
            page.get_by_role("button", name="Crear organización").click()
            page.get_by_label("Nombre de la organización").fill("Danil test")
        code = page.get_by_label("Código de promoción")
        code.fill("  INVALIDO  ")
        page.get_by_role("button", name="Continuar al pago").click()
        page.get_by_text("Este código de promoción no es válido para el plan.", exact=True).wait_for()
        assert code.get_attribute("aria-invalid") == "true"
        calls = page.evaluate("window.billingCalls")
        assert "promo:INVALIDO" in calls and "checkout-status" not in calls
        assert page.url.startswith(BASE)
        code.fill("OTRO")
        assert code.get_attribute("aria-invalid") is None
    retry = browser.new_page()
    retry.add_init_script("""
      const interval = window.setInterval.bind(window);
      window.setInterval = (run, delay, ...args) => interval(run, delay === 30000 ? 100 : delay, ...args);
    """)
    retry.goto(BASE + "?catalog=retry")
    retry.locator("article").get_by_text("Team", exact=True).wait_for(timeout=5000)
    assert retry.evaluate("window.billingCalls").count("catalog") >= 2
    browser.close()

print("billing interface: 20 cases passed")

# Puertos 139 y 445 abiertos en esta PC

La revisión de la computadora del Centro de seguridad encontró abiertos los puertos **139** y **445**. No es un fallo de Zinarix Studio: son de Windows.

## Qué son

- **445 (SMB):** compartir archivos e impresoras de Windows ("carpetas compartidas", `\\PC\carpeta`).
- **139 (NetBIOS):** la forma antigua de lo mismo, para equipos viejos de la red.

Windows los abre cuando está encendido **Uso compartido de archivos e impresoras**. Escuchan en la red local; el router de casa normalmente no los deja llegar desde internet.

## ¿Hay que cerrarlos?

- **Si compartes carpetas o una impresora con otra PC de la casa:** déjalos, pero solo en la red **Privada**.
- **Si no compartes nada:** ciérralos. Es la puerta que usaron gusanos como WannaCry dentro de redes locales.
- **En redes públicas** (café, aeropuerto, hotel): siempre cerrados.

## Cómo cerrarlos (Windows 11)

1. **Configuración → Red e Internet → Configuración de red avanzada → Configuración de uso compartido avanzado.**
2. En **Redes públicas**: apaga **Uso compartido de archivos e impresoras** y **Detección de redes**.
3. Si no compartes nada en casa, apágalos también en **Redes privadas**.
4. Comprueba que tu red de casa sea **Privada** y la de fuera **Pública**: **Configuración → Red e Internet → Wi-Fi (o Ethernet) → Propiedades → Tipo de perfil de red**.
5. Solo para 139: **Panel de control → Centro de redes → Cambiar configuración del adaptador →** clic derecho en el adaptador **→ Propiedades → Protocolo de Internet versión 4 → Propiedades → Opciones avanzadas → WINS → Deshabilitar NetBIOS sobre TCP/IP**.

## Cómo comprobarlo

- En Zinarix: **Centro de seguridad → Revisar la computadora** (o el escáner de puertos sobre `127.0.0.1`, puertos 139 y 445).
- En PowerShell: `Get-NetTCPConnection -State Listen -LocalPort 139,445` no debe listar nada después de cerrarlos (puede hacer falta reiniciar).

SMBv1 debe estar apagado aunque compartas archivos: `Get-WindowsOptionalFeature -Online -FeatureName SMB1Protocol` tiene que decir `Disabled`.

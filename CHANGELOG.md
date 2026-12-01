# Changelog

Versions follow [Semantic Versioning](https://semver.org/). Releases are published under the npm tag `latest`; pre-releases under `beta`.

## 0.1.0-beta.3

A device that does not connect now says why, in the log and on the settings page. Nothing to set, and your settings are kept.

- **The reason a device is not reachable is shown**: it has not announced itself on the network Homebridge is on, or it was found at an address and the connection failed (with the device's own answer), or the device closed the connection. The same sentence is in the log line that says "No Response".
- **The settings page shows who is connected at once**, instead of up to a minute later.

**بالعربية**

الجهاز الذي يتعذر الاتصال به يذكر السبب الآن في السجل وفي صفحة الإعدادات. لا تحتاج إعداد شيء، وتبقى إعداداتك كما هي.

- **يظهر سبب تعذر الوصول إلى الجهاز**: لم يعلن عن نفسه على الشبكة التي عليها Homebridge، أو وُجد على عنوان وفشل الاتصال (مع ردّ الجهاز نفسه)، أو أغلق الجهاز الاتصال. والجملة نفسها تظهر في سطر السجل الذي يقول «No Response».
- **صفحة الإعدادات تعرض المتصل من الأجهزة فورًا** بدل الانتظار حتى دقيقة.

## 0.1.0-beta.2

The code to scan can now be read by the Tuya app. Nothing to set, and your settings are kept.

- **The code to scan was cut off** at its right and bottom edges on the settings page, so the Tuya and Smart Life apps could not read it. It is now drawn whole, larger, with a white margin around it.

**بالعربية**

صار تطبيق Tuya يقرأ رمز المسح. لا تحتاج إعداد شيء، وتبقى إعداداتك كما هي.

- **كان رمز المسح مقطوعًا** من حافتيه اليمنى والسفلى في صفحة الإعدادات، فتعذّرت قراءته على تطبيقي Tuya و Smart Life. يُرسم الآن كاملًا وبحجم أكبر وحوله هامش أبيض.

## 0.1.0-beta.1

The first trial release: link your Tuya or Smart Life account once by scanning a code, and your plugs, switches and dimmers are in Apple Home with local control.

- **Account link with no developer account.** Type the User Code shown in the Tuya or Smart Life app, scan the code the settings page shows, and confirm in the app. Your password is never asked for.
- **Your devices are brought for you.** Names, rooms, kinds, data points and the local key of each device come from the account; nothing is typed per device. A progress bar shows the four stages: account, devices, network, match.
- **Local control.** Commands and state go directly between Homebridge and the device on your home network (Tuya protocol 3.1 to 3.5). A change made at the device or in the app shows in Apple Home at once.
- **Addresses are found and followed.** Each device is found by listening on the network; an IP address that changes is followed. A device on another network can be given a fixed address in its options.
- **Plugs, sockets with several switches or USB, wall switches, dimmers and simple lights.** A socket with a USB port opens on round buttons, like a power strip, one for the socket and one for the USB port; each is named after the device.
- **"Inching" (auto-off) as an optional switch (trial).** Turns the feature on and off; the time stays as set in the Tuya app.
- **"No Response" when a device stops answering** for more than 20 seconds, and back by itself when it returns.
- **Its own space.** Its own platform name, child bridge, accessory IDs and storage folder. Another Tuya plugin's settings are read only when you press the button for it, and never written.
- **Settings page in English and Arabic**, with options under each device, removal with confirmation, and "Delete this plugin's data".

**بالعربية**

أول إصدار تجريبي: اربط حسابك في Tuya أو Smart Life مرة واحدة بمسح رمز، فتظهر مقابسك ومفاتيحك ومخفّتاتك في تطبيق المنزل بتحكم محلي.

- **ربط الحساب بدون حساب مطور.** اكتب رمز المستخدم الظاهر في تطبيق Tuya أو Smart Life، وامسح الرمز الذي تعرضه صفحة الإعدادات، ثم أكّد في التطبيق. كلمة المرور تبقى عندك دائمًا.
- **تُجلب أجهزتك عنك.** تأتي الأسماء والغرف والأنواع ونقاط البيانات والمفتاح المحلي لكل جهاز من الحساب، دون إدخال لكل جهاز. شريط تقدم يعرض المراحل الأربع: الحساب، الأجهزة، الشبكة، المطابقة.
- **تحكم محلي.** الأوامر والحالة تنتقل مباشرة بين Homebridge والجهاز على شبكة بيتك (بروتوكول Tuya من 3.1 إلى 3.5). التغيير من الجهاز نفسه أو من التطبيق يظهر في تطبيق المنزل فورًا.
- **العناوين تُكتشف وتُتابع.** يُعثر على كل جهاز بالاستماع على الشبكة، وإذا تغيّر عنوان IP تتبعه الإضافة. الجهاز الموجود على شبكة أخرى يمكن إعطاؤه عنوانًا ثابتًا من خياراته.
- **المقابس، والمقابس بعدة مفاتيح أو بمنفذ USB، والمفاتيح الجدارية، والمخفّتات والمصابيح البسيطة.** المقبس الذي فيه منفذ USB يُفتح على أزرار دائرية مثل مشترك الكهرباء، زر للمقبس وزر لمنفذ USB، ويبدأ اسم كل زر باسم الجهاز.
- **الإيقاف التلقائي (Inching) مفتاحًا اختياريًا (تجريبي).** يفعّل الميزة ويوقفها، وتبقى المدة كما ضُبطت في تطبيق Tuya.
- **«لا يستجيب» عند توقف الجهاز عن الرد** أكثر من 20 ثانية، ويعود بنفسه عند رجوعه.
- **مساحة خاصة بها.** اسم منصة خاص وجسر فرعي خاص ومعرّفات ملحقات خاصة ومجلد تخزين خاص. إعدادات إضافات Tuya الأخرى تُقرأ عند ضغط الزر فقط، وتبقى دون أي كتابة فيها.
- **صفحة الإعدادات بالعربية والإنجليزية**، مع الخيارات تحت كل جهاز، والإزالة بتأكيد، و«حذف بيانات هذه الإضافة».

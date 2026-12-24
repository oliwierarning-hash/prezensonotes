# PrezensoNotes

**Notatki ze spotkań na Windows, które piszą się same.** PrezensoNotes nagrywa Twój mikrofon i dźwięk komputera (Zoom, Teams, Google Meet i inne), robi transkrypcję w Groq (Whisper) i zamienia rozmowę w uporządkowaną notatkę z action planem w Google Gemini.

Interfejs po **polsku (domyślnie) i angielsku**. 🇬🇧 [English README](README.md)

- Dwa osobne kanały: **Ty** (mikrofon) i **rozmówcy** (dźwięk systemu), więc transkrypcja wie, kto co powiedział.
- Działa z każdą aplikacją do rozmów, bez bota na spotkaniu.
- Notatka ma podsumowanie, tematy, decyzje, kwestie otwarte i action plan. Każdy punkt prowadzi do fragmentu transkrypcji, z którego pochodzi.
- Aplikacja sprawdza pracę modelu: cytaty i terminy, których nie ma w transkrypcji, oznacza jako „do weryfikacji”.
- Zauważa, że aplikacja do rozmów używa mikrofonu. Wtedy pyta, czy nagrywać.
- Wszystko zostaje na komputerze. Audio jest usuwane zaraz po transkrypcji.

> **Najpierw zgoda.** Poinformuj uczestników o nagrywaniu i uzyskaj ich zgodę. Przepisy różnią się między krajami (np. w Niemczech są surowe). To nie jest porada prawna.

## Wymagania

- **Windows 10 lub 11.**
- **[Node.js](https://nodejs.org) 22 lub nowszy** oraz **[Git](https://git-scm.com)**.
- **Słuchawki** (zalecane). Bez nich mikrofon łapie rozmówców z głośników. Aplikacja wykrywa większość echa, ale ze słuchawkami transkrypcja jest dużo czystsza.
- **Klucz API Groq** (transkrypcja) i **klucz API Gemini** (notatki). Obie usługi mają darmowe progi.

## Instalacja

Otwórz PowerShell w folderze, w którym ma być aplikacja:

```powershell
git clone https://github.com/oliwierarning-hash/prezensonotes.git
```

```powershell
cd prezensonotes
```

```powershell
npm install
```

```powershell
npm start
```

`npm start` buduje i otwiera aplikację. Skrót na pulpicie (uruchamia ostatnią zbudowaną wersję bez terminala):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
```

Skrót wskazuje ten folder, więc go potem nie przenoś (albo uruchom skrypt ponownie). Po pobraniu aktualizacji uruchom raz `npm start`, żeby przebudować aplikację.

Zamknięcie okna chowa aplikację do zasobnika. Wyłączysz ją przez ikonę w zasobniku → **Zakończ**.

## Podłączenie API (Groq i Gemini)

Aplikacja nie zawiera żadnych kluczy. Każdy używa własnych.

1. **Groq:** zaloguj się na [console.groq.com](https://console.groq.com) → **API Keys** → **Create API Key**. Skopiuj klucz (pokazuje się tylko raz).
2. **Gemini:** zaloguj się na [aistudio.google.com](https://aistudio.google.com) → **Get API key** → **Create API key**. Skopiuj klucz.
3. W aplikacji otwórz **Ustawienia**, wklej klucze w pola **Groq (transkrypcja)** i **Gemini (notatki)**, a potem kliknij **Zapisz ustawienia**.
4. Kliknij **Sprawdź połączenia**. Test wysyła tylko ton testowy i wymyśloną rozmowę.
5. Zrób **Test słuchawek** razem z testem głośnika w Zoomie lub Meet. Oba mierniki muszą reagować.

**Klucze wpisuj wyłącznie w ustawieniach aplikacji.** Nigdy w plikach tego folderu, w zgłoszeniach na GitHubie ani w czacie.

Przed nagrywaniem prawdziwych spotkań sprawdź aktualne cenniki oraz zasady przechowywania i wykorzystania danych u obu dostawców. Darmowe progi mogą mieć inne zasady niż płatne.

### Inne usługi i porównanie

W **Ustawieniach** możesz też wybrać **DeepInfra** (transkrypcja i notatki, jeden klucz) albo **Qwen** z Alibaba (notatki, klucz i adres z konsoli Model Studio). Wystarczą klucze usług, które wybierzesz.

`npm run porownaj` sprawdza wszystkie usługi z zapisanym kluczem na wymyślonej rozmowie z `proba/rozmowa.json` i zapisuje raport w folderze `porownanie`. Własne nagranie: `npm run porownaj -- "C:\sciezka\nagranie.mp3"`. Takie nagranie trafia do **wszystkich** usług z zapisanym kluczem, a raport zawiera pełną treść rozmowy.

## Inny komputer lub inny użytkownik

Wszystko, co prywatne, jest przypisane do **użytkownika Windows** i leży poza folderem projektu:

| Co | Gdzie |
|---|---|
| Notatki, transkrypcje, ustawienia, czekające fragmenty audio | `%APPDATA%\prezensonotes` |
| Klucze API | w `settings.json` w tym folderze, **zaszyfrowane przez Windows** dla danego konta |

- **Nowy komputer albo inna osoba:** zainstaluj aplikację i wpisz **własne** klucze. Nic z Twojego komputera nie jest potrzebne.
- **Inny użytkownik Windows na tym samym komputerze:** ma własne, puste notatki i własne klucze. Nie widzi Twoich.
- **Kluczy nie da się skopiować:** szyfrowanie jest powiązane z kontem Windows. Skopiowany `settings.json` nie odszyfruje się gdzie indziej, więc wpisz klucze ponownie.
- **Przeniesienie notatek:** zamknij aplikację i skopiuj cały folder `%APPDATA%\prezensonotes` na nowy komputer. Potem wpisz tam klucze.

## Jak to działa

1. **Nagrywanie:** mikrofon i dźwięk urządzenia wyjściowego Windows to dwa osobne strumienie cięte na krótkie fragmenty w pauzach.
2. **Kolejka:** każdy fragment trafia najpierw na dysk, potem do Groq. Bez klucza lub internetu czeka i zostaje wysłany później. Plik audio jest usuwany po zapisaniu tekstu.
3. **Echo:** bez słuchawek aplikacja porównuje tekst „Ja” i „Oni” z tego samego momentu. Wyraźne kopie ukrywa i pomija w notatkach, niepewne oznacza. Przycisk **to moje słowa** przywraca fragment.
4. **Notatka:** po kliknięciu **Stwórz notatkę** transkrypcja i Twoje hasła trafiają do Gemini razem ze ścisłym schematem JSON i szablonem (Ogólne, 1:1, Spotkanie z klientem, Notatka głosowa).
5. **Kontrola:** aplikacja sprawdza, czy wskazane fragmenty istnieją, czy cytaty i słowa o terminach padły dosłownie oraz czy daty są poprawne. To, co nie przejdzie kontroli, oznacza jako „do weryfikacji” z powodem.
6. **Wykrywanie spotkań:** aplikacja co kilka sekund sprawdza w Windows, czy Zoom, Teams, Webex lub przeglądarka używa mikrofonu. Wtedy pyta, czy nagrywać. Bez kliknięcia nic nie nagrywa.

## Poprawianie notatki

- **Ręcznie:** notatka to zwykły tekst, w którym zawsze możesz pisać. Enter dodaje punkt lub zadanie, a Backspace w pustej linii ją usuwa. Właściciela i termin zadania zmieniasz, klikając je. Nagłówki sekcji (Podsumowanie, Decyzje itd.) są stałe. Zmiany zapisują się od razu.
- **Popraw głosem:** mówisz, co zmienić, np. „Ofertę wysyłam do czwartku, a punkt o ubezpieczeniu usuń”, i klikasz **Zastosuj**. Aplikacja pokazuje, co usłyszała i ile zmian naniosła. Punkty, o których nie mówisz, zostają bez zmian. Gdy czegoś nie rozumie, pisze o tym zamiast zgadywać.
- **Cofnij** (lub Ctrl+Z): wraca do poprzedniej wersji, także o kilka kroków. Działa do zamknięcia aplikacji.

## Klienci i wysyłka do Prezenso

W notatce możesz wpisać klienta. Aplikacja numeruje rozmowy z każdą osobą osobno, a numer możesz poprawić. Przycisk **Wyślij do Prezenso** zapisuje notatkę jako JSON i Markdown na gałęzi `notatki` prywatnego repozytorium GitHub. Potrzebujesz [GitHub CLI](https://cli.github.com) po `gh auth login` i repozytorium wpisanego w Ustawieniach. Gałąź `notatki` musi już istnieć. Transkrypcja, nagranie i „Moje notatki” nie są wysyłane, a wysyłka do publicznego repozytorium jest zablokowana.

## Prywatność

- W repozytorium nie ma kluczy ani danych osobowych. `.gitignore` dodatkowo wyklucza pliki `.env`, bazy danych, `settings.json` i nagrania.
- Fragmenty audio trafiają do wybranej usługi transkrypcji (domyślnie Groq). Transkrypcja i Twoje hasła trafiają do wybranej usługi notatek (domyślnie Gemini), tylko gdy klikniesz **Stwórz notatkę** albo **Sprawdź połączenia**. Przy poprawce głosowej nagranie trafia do usługi transkrypcji, a jego tekst i obecna notatka do usługi notatek. Nagranie nie jest zapisywane na dysku.
- Klucze zostają w procesie głównym aplikacji. Interfejs ich nie widzi.

## Język

Przyciski **PL | EN** na dole paska bocznego (albo Ustawienia) przełączają język interfejsu. Domyślnie jest polski. Język samych notatek ustawiasz osobno („Język notatek”). Język pojedynczego spotkania zmienisz na dole jego notatki.

## Problemy

- **Miernik „Rozmówcy” stoi:** Zoom lub Meet gra prawdopodobnie na innym urządzeniu niż domyślne. Ustaw to samo urządzenie jako domyślne i „do komunikacji” w ustawieniach dźwięku Windows.
- **Windows blokuje `electron.exe` lub narzędzia budujące:** Inteligentne sterowanie aplikacjami (Smart App Control) może blokować niepodpisane pliki w `node_modules`. Możesz je dopuścić lub wyłączyć tę ochronę w Zabezpieczeniach Windows. Zrób to tylko świadomie, bo obniża to ochronę całego komputera.
- **`npm install` nie rozpakowuje Electrona:** pobierz pasujący plik `electron-v<wersja>-win32-x64.zip` z [wydań Electrona na GitHubie](https://github.com/electron/electron/releases), sprawdź sumę SHA-256 w `SHASUMS256.txt` i rozpakuj go do `node_modules\electron\dist`.
- **Komunikaty o limicie:** darmowe progi mają limity na minutę. Aplikacja sama czeka i ponawia.

## Rozwój

`npm test` buduje projekt i uruchamia testy logiki. Opis struktury kodu jest w [README.md](README.md#development).

## Licencja

[MIT](LICENSE): możesz używać, kopiować, zmieniać i udostępniać ten kod, także komercyjnie, pod warunkiem zachowania informacji o prawach autorskich i treści licencji. Kod jest udostępniany bez żadnej gwarancji.

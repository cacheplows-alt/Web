/**
 * Google Apps Script to handle quote submissions from Cache Cow Snow Plows.
 *
 * INSTRUCTIONS:
 * 1. Open your Google Sheet.
 * 2. Go to Extensions > Apps Script.
 * 3. Paste this code into Code.gs, replacing everything.
 * 4. Click Deploy > Manage Deployments > edit existing > New Version > Deploy.
 */

/**
 * Run this function ONCE from the Apps Script editor (Run > testEmail)
 * to authorize MailApp. You'll see a "Review Permissions" popup — accept it.
 * After that, emails from doPost will work automatically.
 */
function testEmail() {
  MailApp.sendEmail(
    "cacheplows@gmail.com",
    "Cache Cow - Email Authorization Test",
    "If you're reading this, MailApp is authorized and emails will work correctly!"
  );
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(10000);

  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();

    // Parse the JSON data sent from the frontend
    var data = JSON.parse(e.postData.contents);

    // Create headers if the sheet is empty
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(["Timestamp", "Name", "Phone", "Email", "Address", "Service Type", "Size", "Details"]);
    }

    // Append the new quote request
    sheet.appendRow([
      new Date(),
      data.name,
      data.phone,
      data.email,
      data.address,
      data.serviceType,
      data.size,
      data.details
    ]);

    // --- Email 1: Internal notification to business ---
    var internalSubject = "NEW SNOW PLOW QUOTE: " + data.name;
    var internalBody = "New Quote Request Received:\n\n" +
                       "Name: "    + data.name        + "\n" +
                       "Phone: "   + data.phone       + "\n" +
                       "Email: "   + data.email       + "\n" +
                       "Address: " + data.address     + "\n" +
                       "Service: " + data.serviceType + "\n" +
                       "Size: "    + data.size        + "\n" +
                       "Details: " + data.details     + "\n\n" +
                       "Timestamp: " + new Date().toString();

    MailApp.sendEmail("cacheplows@gmail.com", internalSubject, internalBody);

    // --- Email 2: Confirmation to the customer ---
    var customerSubject = "We received your quote request - Cache Cow Snow Plows";
    var customerBody = "Hi " + data.name + ",\n\n" +
                       "Thanks for reaching out to Cache Cow Snow Plows! We've received your quote request and will get back to you within 24 hours.\n\n" +
                       "Here's a summary of what you submitted:\n\n" +
                       "Service: " + data.serviceType + "\n" +
                       "Address: " + data.address     + "\n" +
                       "Size: "    + data.size        + "\n" +
                       "Details: " + data.details     + "\n\n" +
                       "If you have any urgent questions, give us a call!\n\n" +
                       "- Cache Cow Snow Plows";

    MailApp.sendEmail(data.email, customerSubject, customerBody);

    return ContentService
      .createTextOutput(JSON.stringify({ "result": "success" }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ "result": "error", "error": err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

> **Superseded.** The published policy is `apps/web/src/content/legal/privacy.ko.mdx` (https://tarry.here/privacy) and `privacy.en.mdx` (https://tarry.here/en/privacy). Edit those, not this draft.

<!-- DRAFT. Generated on 2026-12-05 with App Privacy Policy Generator (nisrulz, commit 906e635, English, GDPR privacy template + T&C template), then Tarry-specific sections were added. Not legal advice. -->

# Privacy Policy

This privacy policy is applicable to the Tarry app for mobile devices and desktop computers (Windows and macOS), together with any related services operated by Peter's Place (collectively, the "Application"). Peter's Place is hereinafter referred to as the "Service Provider".

## Data Controller Information

Peter's Place acts as the Data Controller responsible for the processing of your personal data.

- Name: Peter's Place
- Email: me@peters.place

For data protection inquiries and to exercise your GDPR rights, please contact the Data Controller using the contact information above.

## What information does the Application obtain and how is it used?

The Application and related services acquire the information you supply when you download, access, or register for the service. An account is required to use the Application.

The Service Provider may also use the information you provide to send important information, required notices, and, where permitted by law, marketing communications.

## What specific data does Tarry handle, and where is it stored?

Tarry is a personal assistant that runs on a desktop computer you designate as your "Core Device", with companion apps on your other devices. Different kinds of data are stored in different places:

| Data | Where it is stored | Retention |
|---|---|---|
| Account information (email address, encrypted password) | Service Provider's backend (Supabase) | Until you delete your account |
| Chat messages and agent-generated UI content | Service Provider's backend (Supabase) | Until you delete them or your account |
| To-dos, categories, bookmarks, reminders | Service Provider's backend (Supabase) | Until you delete them or your account |
| Calendar events (if you connect Google Calendar) | Your Google account, with a synchronized copy in the Service Provider's backend | Until you delete them, disconnect Google Calendar, or delete your account |
| Google OAuth refresh token | Service Provider's backend, encrypted | Until you disconnect Google Calendar or delete your account |
| Device information and push notification tokens | Service Provider's backend (Supabase) | Until you unlink the device or delete your account |
| Files you share between your devices | Cloudflare storage, temporarily | Deleted once every linked device has received the file, and in any case no later than 3 days after upload |
| Long-term assistant memory | Only on your Core Device | Until you delete it in the Application |
| Encrypted memory backups (optional) | Cloudflare storage, encrypted on your Core Device before upload | Until you delete them or your account. The Service Provider cannot read their contents |
| AI provider API keys | Only on your Core Device (operating system keychain) | Until you remove them. They are never sent to the Service Provider |
| Subscription status | Service Provider's backend. Payment details are handled by Apple, Google, or the payment provider, not by the Service Provider | For the duration of your subscription and as required by law |

**AI providers.** The Application runs AI tools installed on your Core Device (such as Claude Code, OpenAI Codex, or Ollama). When you use Claude Code or Codex, your prompts and related content are sent from your Core Device directly to Anthropic or OpenAI using your own API key, under your own agreement with that provider. The Service Provider does not receive your API key. Ollama runs locally on your Core Device. Messages you send from another device are relayed to your Core Device through the Service Provider's backend.

**Google user data.** If you connect Google Calendar, the Application accesses your calendar only to display, create, update, and delete events at your request and to send you reminders. The Application's use of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements. Google user data is not used for advertising and is not sold.

## Legal basis for processing your personal data

Where the GDPR applies, the Service Provider relies on one or more lawful bases to process your personal data, including:

- Contract performance: processing necessary to provide the Application or fulfil a contract with you.
- Consent: where you have given explicit consent to processing, including for marketing, analytics, or optional features. You may withdraw consent at any time without affecting processing that occurred before withdrawal.
- Legitimate interests: where processing is necessary for the Service Provider's specific legitimate interests, such as maintaining network and information security, preventing fraud and abuse, or improving the Application's core functionality through analytics, provided those interests are not overridden by your data protection rights or fundamental freedoms.
- Legal obligation: to comply with laws or government requests.

## Cookies and similar technologies

The Application or its third-party SDKs may use cookies, SDKs, pixels, and similar technologies to support functionality, analytics, and service delivery. Where required by law, the Service Provider will obtain your consent before using non-essential tracking technologies.

## Automated decision-making and profiling

If the Application uses automated decision-making, including profiling, that produces legal effects concerning you or similarly significantly affects you, you have the right to request human review, express your point of view, and contest the decision. Information about the logic involved and the likely consequences of that processing will be provided where required by law.

## What information does the Application collect automatically?

In addition, the Application may collect certain information automatically, including, but not limited to, the type of mobile device or desktop computer you use, your device's unique device ID or identifier, the IP address of your mobile device or desktop computer, your operating system, the type of browser you use, and information about the way you use the Application.

## Does the Application collect precise real time location information of the device?

This Application does not gather precise information about the location of your mobile device or desktop computer.

## Does the Application use Artificial Intelligence (AI) technologies?

The Application uses Artificial Intelligence (AI) technologies to enhance user experience and provide certain features. The AI components may process user data in the following ways:

- Personalized Content: AI may analyze your usage patterns to deliver content tailored to your preferences and behavior.
- Recommendations: AI may suggest features, services, or content based on your interactions within the Application.
- Automated Functionalities: Certain app features may be powered by AI to automate tasks or improve efficiency.
- Data Protection: All AI processing is performed in accordance with this privacy policy and applicable laws, ensuring your data is handled securely and responsibly.

## Do third parties see and/or have access to information obtained by the Application?

The Service Provider uses third-party service providers to store and transmit your data on its behalf, as described in the table above (Supabase for the backend database and real-time relay, Cloudflare for temporary file transfer and encrypted backups, Google for Calendar sync and Android push notifications, and Apple for iOS push notifications). The Service Provider does not sell your personal data. The Service Provider may share your information with third parties in the ways that are described in this privacy statement.

## International Data Transfers

The Service Provider or its third-party service providers may transfer personal data outside the European Economic Area (EEA). Where such transfers occur, the Service Provider will use an appropriate transfer mechanism required by GDPR Chapter V.

- Adequacy decisions by the European Commission
- Standard Contractual Clauses (SCCs) approved by the European Commission
- Other safeguards or derogations recognized under GDPR Chapter V, including consent where legally permitted

Countries outside the EEA may not provide the same level of data protection as the EEA. Where required by law, the Service Provider will apply appropriate safeguards and obtain any consent required for the transfer.

Please note that the Application utilizes third-party services that have their own Privacy Policy about handling data. Below are the links to the Privacy Policy of the third-party service providers used by the Application:

- [Google Play Services](https://www.google.com/policies/privacy/)
- [Supabase](https://supabase.com/privacy)
- [Cloudflare](https://www.cloudflare.com/privacypolicy/)
- [Google Calendar (Google APIs)](https://policies.google.com/privacy)

The Service Provider may disclose User Provided and Automatically Collected Information:

- as required by law, such as to comply with a subpoena, or similar legal process;
- when they believe in good faith that disclosure is necessary to protect their rights, protect your safety or the safety of others, investigate fraud, or respond to a government request;
- with their trusted services providers who work on their behalf, do not have an independent use of the information the Service Provider discloses to them, and have agreed to adhere to the rules set forth in this privacy statement.

Where the GDPR applies, the Service Provider enters into Data Processing Agreements (DPAs) with third-party service providers that process personal data on its behalf, as required by Article 28 of the GDPR. These DPAs impose the same data protection obligations on those service providers as described in this Privacy Policy.

## What are my opt-out rights?

You can stop further collection of information from your mobile device or desktop computer by uninstalling the Application. Uninstalling will stop the Application from collecting data from your device, but it does not automatically delete information that has already been transmitted to the Service Provider or to third parties.

To request deletion of your personal data, withdraw consent, or exercise any of your rights, contact the Service Provider at me@peters.place.

## What is the data retention policy and how can you manage your information?

The Service Provider retains personal data based on its necessity for the stated purposes:

- User Provided Data: Retained for the duration of your use of the Application plus 12 months thereafter, unless longer retention is required by law
- Automatically Collected Data: Retained for up to 24 months from collection, unless longer retention is required for legal compliance or security purposes
- Aggregated and Anonymized Data: Retained indefinitely as it no longer identifies you
- Data required for legal compliance: Retained as long as required by applicable law

You have the right to request deletion of your personal data at any time, except where retention is required by law. If you'd like the Service Provider to delete User Provided Data that you have provided via the Application, please contact them at me@peters.place and they will respond within the time required by applicable law. Please note that some User Provided Data may be required in order for the Application to function properly.

## Data Deletion

You can request deletion of your personal data or account by contacting the Service Provider at me@peters.place. The Service Provider will process your request within the timeframes required by applicable law.

Upon verification of your identity, the Service Provider will delete your personal data from its systems, except where retention is required for legal compliance or legitimate business purposes.

## How does the Application address children's privacy?

The Application is not intended for children under 14 years of age, or where a higher age of digital consent is established under applicable law. The Service Provider does not knowingly solicit data from children or market the Application to them.

Where parental or guardian consent is required under applicable law, the Application is not intended for use without that consent. The Service Provider does not knowingly collect personally identifiable information from children under 14 years of age, or where a higher age of digital consent is established by applicable law, in violation of applicable law. In the event the Service Provider discovers that a child has provided personal information, the Service Provider will immediately delete this from their servers. If you are a parent or guardian and you are aware that your child has provided the Service Provider with personal information, please contact the Service Provider (me@peters.place) so that they will be able to take the necessary actions.

## How is your information kept secure?

The Service Provider is committed to safeguarding the confidentiality of your information. The Service Provider implements physical, electronic, and procedural safeguards to protect information it processes and maintains. For example, access is limited to authorized employees and contractors who need to know that information to operate, develop, or improve the Application. However, no security system can prevent all potential security breaches.

## Data Breach Notification

In the event of a personal data breach that poses a risk to your rights and freedoms, the Service Provider will notify the relevant supervisory authority within 72 hours of becoming aware of the breach, as required by applicable law. Where the breach is likely to result in a high risk to your rights and freedoms, the Service Provider will also notify you without undue delay, providing information about the nature of the breach, the categories of data affected, and the measures taken or proposed to address the breach.

## How will you be informed of changes to this Privacy Policy?

The Service Provider may update this Privacy Policy from time to time. The Service Provider will notify you of material changes by posting the updated Privacy Policy with an effective date. Where required by law, the Service Provider will seek your consent to material changes before they take effect.

Previous versions of this Privacy Policy will be maintained and made available upon request by contacting the Service Provider at me@peters.place.

This privacy policy is effective as of 2026-12-06

## What are your GDPR data protection rights?

Under the GDPR, you have the following rights:

- Right of Access: You can request access to your personal data.
- Right to Rectification: You can request correction of inaccurate data.
- Right to Erasure: You can request deletion of your personal data (the "right to be forgotten").
- Right to Restrict Processing: You can request that the Data Controller limits how they use your data.
- Right to Data Portability: You can request a copy of your data in a structured, commonly used, machine-readable format.
- Right to Object: You can object to processing based on legitimate interests. You have an absolute right to object to processing for direct marketing purposes at any time.
- Right to Withdraw Consent: Where processing is based on your consent, you can withdraw it at any time. Withdrawal is as simple as toggling preferences in the Application's settings or contacting the Data Controller.
- Rights Regarding Automated Decision-Making: You have rights related to automated decisions that affect you.

If you believe your data protection rights have been violated, you have the right to lodge a complaint with your local Data Protection Authority. Contact details for each country's Data Protection Authority can be found at: https://edpb.ec.europa.eu/about-edpb/members_en

If you are located in the United Kingdom, you may contact the Information Commissioner's Office at https://ico.org.uk

## What are your California privacy rights (CCPA/CPRA)?

If you are a resident of California, the California Consumer Privacy Act (CCPA) and the California Privacy Rights Act (CPRA) provide you with additional rights regarding your personal information:

- Right to Know: You can request disclosure of the categories and specific pieces of personal information the Service Provider has collected about you.
- Right to Delete: You can request deletion of personal information the Service Provider has collected from you, subject to certain exceptions.
- Right to Correct: You can request correction of inaccurate personal information.
- Right to Opt-Out: You can opt out of the sale or sharing of your personal information for cross-context behavioral advertising.
- Right to Limit Use of Sensitive Personal Information: You can limit the use of your sensitive personal information to essential purposes.
- Right to Non-Discrimination: The Service Provider will not discriminate against you for exercising any of your CCPA/CPRA rights.

To exercise any of these rights, please contact the Service Provider at me@peters.place. The Service Provider will verify your request using the information you provide and respond within the timeframes required by law. You may designate an authorized agent to make a request on your behalf.

## How do you give your consent?

Where processing is based on consent, you provide that consent by affirmatively opting in to the relevant feature or action. You may withdraw consent at any time without affecting processing carried out before withdrawal. Processing based on other lawful bases, including contract performance, legitimate interests, or legal obligations, is carried out as described above.

## How can you contact the Data Controller?

If you have any questions regarding privacy while using the Application, or have questions about the practices, please contact the Service Provider via email at me@peters.place.

To request deletion of your personal data or to exercise any of your rights, contact the Service Provider using the details provided above. The Service Provider will respond within one month of receiving your request, extendable by up to two months where necessary due to the complexity or volume of requests, as permitted by applicable law.

---

This privacy policy page was generated by [App Privacy Policy Generator](https://app-privacy-policy-generator.nisrulz.com/)
